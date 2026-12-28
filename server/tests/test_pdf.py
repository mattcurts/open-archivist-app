import uuid

import pytest

from app import storage
from app.models import Collection
from app.models.collection import CollectionStatus


@pytest.mark.asyncio
async def test_download_returns_pdf_bytes_for_done_collection(client, db_session):
    collection = Collection(name="Family Album", created_by="alice", status=CollectionStatus.DONE)
    db_session.add(collection)
    await db_session.commit()

    pdf_bytes = b"%PDF-1.4 fake pdf content"
    path = storage.pdf_path(collection.id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(pdf_bytes)

    response = await client.get(f"/collections/{collection.id}/pdf")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.content == pdf_bytes
    assert "family-album.pdf" in response.headers["content-disposition"]


@pytest.mark.asyncio
async def test_download_rejects_non_done_collection(client, db_session):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.commit()

    response = await client.get(f"/collections/{collection.id}/pdf")

    assert response.status_code == 409


@pytest.mark.asyncio
async def test_download_returns_404_for_missing_collection(client):
    response = await client.get(f"/collections/{uuid.uuid4()}/pdf")

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_download_returns_500_when_file_missing_on_disk(client, db_session):
    collection = Collection(name="Family Album", created_by="alice", status=CollectionStatus.DONE)
    db_session.add(collection)
    await db_session.commit()

    response = await client.get(f"/collections/{collection.id}/pdf")

    assert response.status_code == 500
