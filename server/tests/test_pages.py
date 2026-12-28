import asyncio
import uuid
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app
from app.models import Collection, Page
from app.models.collection import CollectionStatus
from app.routers import collections as collections_router
from tests.conftest import jpeg_bytes


def _fake_image(name: str = "page.jpg") -> dict:
    return {"image": (name, jpeg_bytes(), "image/jpeg")}


async def _make_collection_with_pages(db_session, count: int, status=CollectionStatus.OPEN):
    collection = Collection(name="Family Album", created_by="alice", status=status)
    db_session.add(collection)
    await db_session.flush()

    pages = [
        Page(
            collection_id=collection.id,
            sequence_number=n,
            image_path=f"/data/{n}.jpg",
            scanned_by="alice",
        )
        for n in range(1, count + 1)
    ]
    db_session.add_all(pages)
    await db_session.commit()
    for page in pages:
        await db_session.refresh(page)
    return collection, pages


@pytest.mark.asyncio
async def test_upload_assigns_incrementing_sequence_numbers(client, db_session):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.commit()

    first = await client.post(
        f"/collections/{collection.id}/pages",
        data={"scanned_by": "alice"},
        files=_fake_image("page-1.jpg"),
    )
    second = await client.post(
        f"/collections/{collection.id}/pages",
        data={"scanned_by": "bob"},
        files=_fake_image("page-2.jpg"),
    )

    assert first.status_code == 201
    assert second.status_code == 201
    assert first.json()["sequence_number"] == 1
    assert second.json()["sequence_number"] == 2
    assert first.json()["scanned_by"] == "alice"
    assert second.json()["scanned_by"] == "bob"


@pytest.mark.asyncio
async def test_upload_rejected_for_non_open_collection(client, db_session):
    collection = Collection(
        name="Locked Album", created_by="alice", status=CollectionStatus.PROCESSING
    )
    db_session.add(collection)
    await db_session.commit()

    response = await client.post(
        f"/collections/{collection.id}/pages",
        data={"scanned_by": "alice"},
        files=_fake_image(),
    )

    assert response.status_code == 409


@pytest.mark.asyncio
async def test_upload_rejects_non_image_content_type(client, db_session):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.commit()

    response = await client.post(
        f"/collections/{collection.id}/pages",
        data={"scanned_by": "alice"},
        files={"image": ("page.txt", b"not an image", "text/plain")},
    )

    assert response.status_code == 415


@pytest.mark.asyncio
async def test_upload_returns_404_for_missing_collection(db_session):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.post(
            f"/collections/{uuid4()}/pages",
            data={"scanned_by": "alice"},
            files=_fake_image(),
        )

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_concurrent_uploads_assign_gapless_unique_sequence_numbers(db_session):
    collection = Collection(name="Concurrent Album", created_by="alice")
    db_session.add(collection)
    await db_session.commit()
    collection_id = collection.id

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:

        async def upload(n: int):
            return await ac.post(
                f"/collections/{collection_id}/pages",
                data={"scanned_by": f"scanner-{n}"},
                files=_fake_image(f"page-{n}.jpg"),
            )

        responses = await asyncio.gather(*(upload(n) for n in range(8)))

    assert all(response.status_code == 201 for response in responses)
    sequence_numbers = sorted(response.json()["sequence_number"] for response in responses)
    assert sequence_numbers == list(range(1, 9))


@pytest.mark.asyncio
async def test_concurrent_uploads_persist_without_dropping_or_misattributing_pages(db_session):
    # Complements the gapless-sequence-numbers test above: that test only
    # checks the HTTP response bodies. This confirms the *persisted* state -
    # a bug that dropped a page or mixed up which upload's scanned_by/content
    # landed on which row wouldn't necessarily show up in the response bodies
    # alone, since each response only reflects its own request/response pair.
    #
    # Deliberately does NOT use the `client` fixture here (unlike most tests
    # in this file) - `client` applies `override_get_db`, which routes every
    # request through one shared `db_session`. That's fine for sequential
    # requests, but a single AsyncSession isn't safe for concurrent use, and
    # mixing it into this test's concurrent-upload gather caused a real
    # `IllegalStateChangeError` when this test was first written. Using a
    # bare transport (no override, matching the test above) gives each
    # concurrent request its own independent session via the app's real
    # `get_db`, same as it would under real concurrent traffic.
    collection = Collection(name="Concurrent Album", created_by="alice")
    db_session.add(collection)
    await db_session.commit()
    collection_id = collection.id

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:

        async def upload(n: int):
            return await ac.post(
                f"/collections/{collection_id}/pages",
                data={"scanned_by": f"scanner-{n}"},
                files=_fake_image(f"page-{n}.jpg"),
            )

        responses = await asyncio.gather(*(upload(n) for n in range(8)))
        response_by_sequence = {r.json()["sequence_number"]: r.json() for r in responses}

        detail_response = await ac.get(f"/collections/{collection_id}")

    assert detail_response.status_code == 200
    persisted_pages = detail_response.json()["pages"]

    # Exactly 8 pages persisted - none dropped, none duplicated.
    assert len(persisted_pages) == 8
    assert sorted(p["sequence_number"] for p in persisted_pages) == list(range(1, 9))

    # Each persisted page's scanned_by matches the response for that same
    # sequence_number - no upload's identity got attached to another's row.
    for page in persisted_pages:
        expected = response_by_sequence[page["sequence_number"]]
        assert page["id"] == expected["id"]
        assert page["scanned_by"] == expected["scanned_by"]


@pytest.mark.asyncio
async def test_reorder_swaps_first_and_last_page(client, db_session):
    collection, (page1, page2, page3) = await _make_collection_with_pages(db_session, 3)

    response = await client.patch(
        f"/collections/{collection.id}/pages/order",
        json={
            "pages": [
                {"page_id": str(page1.id), "sequence_number": 3},
                {"page_id": str(page2.id), "sequence_number": 2},
                {"page_id": str(page3.id), "sequence_number": 1},
            ]
        },
    )

    assert response.status_code == 200
    ordered_ids = [page["id"] for page in response.json()]
    assert ordered_ids == [str(page3.id), str(page2.id), str(page1.id)]


@pytest.mark.asyncio
async def test_reorder_rejects_partial_page_set(client, db_session):
    collection, (page1, page2) = await _make_collection_with_pages(db_session, 2)

    response = await client.patch(
        f"/collections/{collection.id}/pages/order",
        json={"pages": [{"page_id": str(page1.id), "sequence_number": 1}]},
    )

    assert response.status_code == 422


@pytest.mark.asyncio
async def test_reorder_rejects_duplicate_sequence_numbers(client, db_session):
    collection, (page1, page2) = await _make_collection_with_pages(db_session, 2)

    response = await client.patch(
        f"/collections/{collection.id}/pages/order",
        json={
            "pages": [
                {"page_id": str(page1.id), "sequence_number": 1},
                {"page_id": str(page2.id), "sequence_number": 1},
            ]
        },
    )

    assert response.status_code == 422


@pytest.mark.asyncio
async def test_reorder_rejects_non_open_collection(client, db_session):
    collection, (page1,) = await _make_collection_with_pages(
        db_session, 1, status=CollectionStatus.PROCESSING
    )

    response = await client.patch(
        f"/collections/{collection.id}/pages/order",
        json={"pages": [{"page_id": str(page1.id), "sequence_number": 1}]},
    )

    assert response.status_code == 409


@pytest.mark.asyncio
async def test_reorder_returns_404_for_missing_collection(client):
    response = await client.patch(
        f"/collections/{uuid.uuid4()}/pages/order",
        json={"pages": []},
    )

    assert response.status_code == 404


async def _upload(client, db_session, content, content_type="image/jpeg", scanned_by="alice"):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.commit()
    return await client.post(
        f"/collections/{collection.id}/pages",
        data={"scanned_by": scanned_by},
        files={"image": ("page.jpg", content, content_type)},
    )


@pytest.mark.asyncio
async def test_upload_extension_comes_from_the_bytes_not_the_content_type(
    client, db_session, tmp_path
):
    response = await _upload(
        client, db_session, jpeg_bytes(), content_type="image/../../../../escaped.txt"
    )

    assert response.status_code == 201
    collection_id = response.json()["collection_id"]
    assert response.json()["image_path"] == str(tmp_path / collection_id / "1.jpg")


@pytest.mark.asyncio
@pytest.mark.parametrize("content", [b"", b"not an image", jpeg_bytes()[:200], b"GIF89a"])
async def test_upload_rejects_unreadable_or_unsupported_images(
    client, db_session, tmp_path, content
):
    response = await _upload(client, db_session, content)

    assert response.status_code == 415
    assert list(tmp_path.iterdir()) == []


@pytest.mark.asyncio
async def test_upload_rejects_images_over_the_size_limit(client, db_session, monkeypatch):
    monkeypatch.setattr(collections_router, "MAX_UPLOAD_BYTES", 10)

    response = await _upload(client, db_session, jpeg_bytes())

    assert response.status_code == 413


@pytest.mark.asyncio
@pytest.mark.parametrize("scanned_by", ["   ", "x" * 101])
async def test_upload_rejects_blank_or_oversized_nickname(client, db_session, scanned_by):
    response = await _upload(client, db_session, jpeg_bytes(), scanned_by=scanned_by)

    assert response.status_code == 422
