import uuid

import pytest
from sqlalchemy.exc import IntegrityError

from app.models import Collection, Page


@pytest.mark.asyncio
async def test_create_collection_and_page(db_session):
    collection = Collection(name="Family Photo Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()

    page = Page(
        collection_id=collection.id,
        sequence_number=1,
        image_path="/data/raw/page-1.jpg",
        scanned_by="alice",
    )
    db_session.add(page)
    await db_session.commit()

    assert collection.id is not None
    assert collection.status.value == "open"
    assert page.id is not None
    assert page.status.value == "uploaded"


@pytest.mark.asyncio
async def test_duplicate_sequence_number_rejected(db_session):
    collection = Collection(name="Family Photo Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()

    db_session.add(
        Page(
            collection_id=collection.id,
            sequence_number=1,
            image_path="/data/raw/page-1.jpg",
            scanned_by="alice",
        )
    )
    await db_session.commit()

    db_session.add(
        Page(
            collection_id=collection.id,
            sequence_number=1,
            image_path="/data/raw/page-1-duplicate.jpg",
            scanned_by="bob",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.commit()


@pytest.mark.asyncio
async def test_page_requires_existing_collection(db_session):
    db_session.add(
        Page(
            collection_id=uuid.uuid4(),
            sequence_number=1,
            image_path="/data/raw/orphan.jpg",
            scanned_by="alice",
        )
    )
    with pytest.raises(IntegrityError):
        await db_session.commit()
