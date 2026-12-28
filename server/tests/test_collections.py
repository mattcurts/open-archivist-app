import uuid
from unittest.mock import Mock

import pytest

from app.celery_app import celery_app
from app.models import Collection, Page
from app.models.collection import CollectionStatus
from tests.conftest import jpeg_bytes


@pytest.fixture
def mock_send_task(monkeypatch):
    mock = Mock()
    monkeypatch.setattr(celery_app, "send_task", mock)
    return mock


async def _make_open_collection_with_page(db_session):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()
    db_session.add(
        Page(
            collection_id=collection.id,
            sequence_number=1,
            image_path="/data/1.jpg",
            scanned_by="alice",
        )
    )
    await db_session.commit()
    return collection


@pytest.mark.asyncio
async def test_create_collection_returns_201_with_server_assigned_fields(client):
    response = await client.post(
        "/collections", json={"name": "Family Photo Album", "created_by": "alice"}
    )

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Family Photo Album"
    assert body["created_by"] == "alice"
    assert body["status"] == "open"
    assert body["id"] is not None
    assert body["created_at"] is not None
    assert body["closed_by"] is None
    assert body["closed_at"] is None


@pytest.mark.asyncio
async def test_create_collection_ignores_client_supplied_privileged_fields(client):
    response = await client.post(
        "/collections",
        json={
            "name": "Family Photo Album",
            "created_by": "alice",
            "id": "00000000-0000-0000-0000-000000000000",
            "status": "done",
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["id"] != "00000000-0000-0000-0000-000000000000"
    assert body["status"] == "open"


@pytest.mark.asyncio
async def test_list_collections_defaults_to_open_only(client, db_session):
    open_one = Collection(name="Open Book", created_by="alice")
    done_one = Collection(name="Done Book", created_by="bob", status=CollectionStatus.DONE)
    db_session.add_all([open_one, done_one])
    await db_session.commit()

    response = await client.get("/collections")

    assert response.status_code == 200
    names = {c["name"] for c in response.json()}
    assert names == {"Open Book"}


@pytest.mark.asyncio
async def test_list_collections_status_filter_can_be_overridden(client, db_session):
    open_one = Collection(name="Open Book", created_by="alice")
    done_one = Collection(name="Done Book", created_by="bob", status=CollectionStatus.DONE)
    db_session.add_all([open_one, done_one])
    await db_session.commit()

    response = await client.get("/collections", params={"status": "done"})

    assert response.status_code == 200
    names = {c["name"] for c in response.json()}
    assert names == {"Done Book"}


@pytest.mark.asyncio
async def test_list_collections_rejects_invalid_status(client):
    response = await client.get("/collections", params={"status": "not-a-status"})

    assert response.status_code == 422


@pytest.mark.asyncio
async def test_get_collection_returns_pages_in_sequence_order(client, db_session):
    collection = Collection(name="Family Photo Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()

    db_session.add_all(
        [
            Page(
                collection_id=collection.id,
                sequence_number=2,
                image_path="/data/raw/page-2.jpg",
                scanned_by="alice",
            ),
            Page(
                collection_id=collection.id,
                sequence_number=1,
                image_path="/data/raw/page-1.jpg",
                scanned_by="alice",
            ),
        ]
    )
    await db_session.commit()

    response = await client.get(f"/collections/{collection.id}")

    assert response.status_code == 200
    body = response.json()
    assert body["id"] == str(collection.id)
    assert [p["sequence_number"] for p in body["pages"]] == [1, 2]
    assert body["pages"][0]["image_path"] == "/data/raw/page-1.jpg"


@pytest.mark.asyncio
async def test_get_collection_returns_empty_pages_list_when_no_pages(client, db_session):
    collection = Collection(name="Empty Book", created_by="alice")
    db_session.add(collection)
    await db_session.commit()

    response = await client.get(f"/collections/{collection.id}")

    assert response.status_code == 200
    assert response.json()["pages"] == []


@pytest.mark.asyncio
async def test_get_collection_404_for_nonexistent_id(client):
    response = await client.get(f"/collections/{uuid.uuid4()}")

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_get_collection_422_for_invalid_uuid(client):
    response = await client.get("/collections/not-a-uuid")

    assert response.status_code == 422


@pytest.mark.asyncio
async def test_mark_done_flips_status_and_enqueues_assembly(client, db_session, mock_send_task):
    collection = await _make_open_collection_with_page(db_session)

    response = await client.post(f"/collections/{collection.id}/done", json={"closed_by": "alice"})

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "processing"
    assert body["closed_by"] == "alice"
    assert body["closed_at"] is not None
    mock_send_task.assert_called_once_with("assemble_collection", args=[str(collection.id)])


@pytest.mark.asyncio
async def test_mark_done_rejects_subsequent_upload(client, db_session, mock_send_task):
    collection = await _make_open_collection_with_page(db_session)

    done_response = await client.post(
        f"/collections/{collection.id}/done", json={"closed_by": "alice"}
    )
    assert done_response.status_code == 200

    upload_response = await client.post(
        f"/collections/{collection.id}/pages",
        data={"scanned_by": "bob"},
        files={"image": ("page.jpg", jpeg_bytes(), "image/jpeg")},
    )
    assert upload_response.status_code == 409


@pytest.mark.asyncio
async def test_mark_done_twice_is_rejected(client, db_session, mock_send_task):
    collection = await _make_open_collection_with_page(db_session)

    first = await client.post(f"/collections/{collection.id}/done", json={"closed_by": "alice"})
    assert first.status_code == 200

    second = await client.post(f"/collections/{collection.id}/done", json={"closed_by": "bob"})
    assert second.status_code == 409


@pytest.mark.asyncio
async def test_mark_done_rejects_empty_collection(client, db_session, mock_send_task):
    collection = Collection(name="Empty Album", created_by="alice")
    db_session.add(collection)
    await db_session.commit()

    response = await client.post(f"/collections/{collection.id}/done", json={"closed_by": "alice"})

    assert response.status_code == 409
    mock_send_task.assert_not_called()


@pytest.mark.asyncio
async def test_mark_done_returns_404_for_missing_collection(client, mock_send_task):
    response = await client.post(f"/collections/{uuid.uuid4()}/done", json={"closed_by": "alice"})

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_mark_done_reopens_collection_if_the_job_cannot_be_queued(
    client, db_session, mock_send_task
):
    collection = await _make_open_collection_with_page(db_session)
    mock_send_task.side_effect = ConnectionError("broker down")

    response = await client.post(f"/collections/{collection.id}/done", json={"closed_by": "alice"})

    assert response.status_code == 503
    body = (await client.get(f"/collections/{collection.id}")).json()
    assert body["status"] == "open"
    assert body["closed_by"] is None
    assert body["closed_at"] is None


@pytest.mark.asyncio
@pytest.mark.parametrize("name", ["", "   ", "x" * 201])
async def test_create_collection_rejects_blank_or_oversized_name(client, name):
    response = await client.post("/collections", json={"name": name, "created_by": "alice"})

    assert response.status_code == 422
