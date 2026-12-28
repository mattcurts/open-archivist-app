import io
from unittest.mock import Mock

import pytest
from pypdf import PdfReader

import app.tasks  # noqa: F401  (registers assemble_collection on celery_app)
from app.celery_app import celery_app
from tests.conftest import requires_ocr_toolchain, text_jpeg_bytes


@pytest.fixture
def mock_send_task(monkeypatch):
    # The real HTTP /done endpoint calls celery_app.send_task(...) to publish
    # to the broker - mocked here (matching this repo's existing convention
    # in test_collections.py) so the test doesn't depend on a real broker
    # round-trip. The task itself is still run for real below, via eager
    # task.apply() (task_always_eager has no effect on send_task).
    mock = Mock()
    monkeypatch.setattr(celery_app, "send_task", mock)
    return mock


@requires_ocr_toolchain
@pytest.mark.asyncio
async def test_full_pipeline_produces_correctly_ordered_searchable_pdf(
    client, db_session, mock_send_task
):
    create_response = await client.post(
        "/collections", json={"name": "Pipeline Test", "created_by": "alice"}
    )
    assert create_response.status_code == 201
    collection_id = create_response.json()["id"]

    # Upload pages in a deliberately shuffled order - the intended reading
    # order is FIRST, SECOND, THIRD, but that's not the upload order below -
    # so this actually exercises the reorder step, not just an
    # already-correct upload order.
    words = ["FIRST", "SECOND", "THIRD"]
    upload_order = [2, 0, 1]
    page_ids = {}
    for idx in upload_order:
        word = words[idx]
        response = await client.post(
            f"/collections/{collection_id}/pages",
            data={"scanned_by": "alice"},
            files={"image": (f"{word}.jpg", text_jpeg_bytes(word), "image/jpeg")},
        )
        assert response.status_code == 201
        page_ids[word] = response.json()["id"]

    reorder_response = await client.patch(
        f"/collections/{collection_id}/pages/order",
        json={
            "pages": [
                {"page_id": page_ids[word], "sequence_number": position + 1}
                for position, word in enumerate(words)
            ]
        },
    )
    assert reorder_response.status_code == 200

    done_response = await client.post(
        f"/collections/{collection_id}/done", json={"closed_by": "alice"}
    )
    assert done_response.status_code == 200
    mock_send_task.assert_called_once_with("assemble_collection", args=[collection_id])

    task = celery_app.tasks["assemble_collection"]
    result = task.apply(args=[collection_id])
    assert result.successful()

    detail_response = await client.get(f"/collections/{collection_id}")
    assert detail_response.status_code == 200
    assert detail_response.json()["status"] == "done"

    pdf_response = await client.get(f"/collections/{collection_id}/pdf")
    assert pdf_response.status_code == 200

    reader = PdfReader(io.BytesIO(pdf_response.content))
    assert len(reader.pages) == 3
    for position, word in enumerate(words):
        page_text = reader.pages[position].extract_text().upper()
        assert word in page_text
