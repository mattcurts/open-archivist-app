import asyncio
import io
from unittest.mock import Mock

import pytest
from httpx import ASGITransport, AsyncClient
from pypdf import PdfReader

import app.tasks  # noqa: F401  (registers assemble_collection on celery_app)
from app.celery_app import celery_app
from app.main import app as fastapi_app
from tests.conftest import requires_ocr_toolchain, text_jpeg_bytes


@pytest.fixture
def mock_send_task(monkeypatch):
    # Mocked so the real /done endpoint doesn't publish to the live broker;
    # each collection's assembly is run for real below via eager task.apply().
    mock = Mock()
    monkeypatch.setattr(celery_app, "send_task", mock)
    return mock


@requires_ocr_toolchain
@pytest.mark.asyncio
async def test_two_collections_finalize_independently_without_cross_contamination(
    db_session, mock_send_task
):
    # Deliberately not using the `client` fixture - it applies
    # override_get_db, which routes every request app-wide through one
    # shared AsyncSession. That's unsafe once two collections' requests run
    # concurrently below. A bare transport gives each request its own independent
    # session, same as real concurrent traffic from two different users
    # would get.
    transport = ASGITransport(app=fastapi_app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        create_a = await ac.post("/collections", json={"name": "Album A", "created_by": "alice"})
        create_b = await ac.post("/collections", json={"name": "Album B", "created_by": "bob"})
        assert create_a.status_code == 201
        assert create_b.status_code == 201
        collection_a_id = create_a.json()["id"]
        collection_b_id = create_b.json()["id"]

        upload_a = await ac.post(
            f"/collections/{collection_a_id}/pages",
            data={"scanned_by": "alice"},
            files={"image": ("a.jpg", text_jpeg_bytes("ALBUMA"), "image/jpeg")},
        )
        upload_b = await ac.post(
            f"/collections/{collection_b_id}/pages",
            data={"scanned_by": "bob"},
            files={"image": ("b.jpg", text_jpeg_bytes("ALBUMB"), "image/jpeg")},
        )
        assert upload_a.status_code == 201
        assert upload_b.status_code == 201

        # Mark both collections done as close to simultaneously as
        # asyncio.gather allows.
        done_a, done_b = await asyncio.gather(
            ac.post(f"/collections/{collection_a_id}/done", json={"closed_by": "alice"}),
            ac.post(f"/collections/{collection_b_id}/done", json={"closed_by": "bob"}),
        )
        assert done_a.status_code == 200
        assert done_b.status_code == 200

        task = celery_app.tasks["assemble_collection"]
        result_a = task.apply(args=[collection_a_id])
        result_b = task.apply(args=[collection_b_id])
        assert result_a.successful()
        assert result_b.successful()

        detail_a = await ac.get(f"/collections/{collection_a_id}")
        detail_b = await ac.get(f"/collections/{collection_b_id}")
        assert detail_a.status_code == 200
        assert detail_b.status_code == 200
        assert detail_a.json()["status"] == "done"
        assert detail_b.json()["status"] == "done"

        pdf_a = await ac.get(f"/collections/{collection_a_id}/pdf")
        pdf_b = await ac.get(f"/collections/{collection_b_id}/pdf")
        assert pdf_a.status_code == 200
        assert pdf_b.status_code == 200

    text_a = PdfReader(io.BytesIO(pdf_a.content)).pages[0].extract_text().upper()
    text_b = PdfReader(io.BytesIO(pdf_b.content)).pages[0].extract_text().upper()

    # Each collection's PDF contains its own content...
    assert "ALBUMA" in text_a
    assert "ALBUMB" in text_b
    # ...and not the other's - the real point of "finalize independently".
    assert "ALBUMB" not in text_a
    assert "ALBUMA" not in text_b
