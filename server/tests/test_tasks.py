import io
import logging
import uuid

import pytest
from PIL import Image

import app.tasks  # noqa: F401  (registers assemble_collection on celery_app)
from app import storage
from app.celery_app import celery_app
from app.models import Collection, Page
from tests.conftest import requires_ocr_toolchain


@pytest.mark.asyncio
@requires_ocr_toolchain
async def test_assemble_collection_task_is_registered_and_resolvable(db_session, caplog):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()

    path = storage.page_image_path(collection.id, 1, "jpg")
    path.parent.mkdir(parents=True, exist_ok=True)
    buffer = io.BytesIO()
    Image.new("RGB", (16, 16), color=(255, 0, 0)).save(buffer, format="JPEG")
    path.write_bytes(buffer.getvalue())
    db_session.add(
        Page(
            collection_id=collection.id, sequence_number=1, image_path=str(path), scanned_by="alice"
        )
    )
    await db_session.commit()

    task = celery_app.tasks["assemble_collection"]
    with caplog.at_level(logging.INFO):
        result = task.apply(args=[str(collection.id)])

    assert result.successful()
    assert any("assemble_collection" in message for message in caplog.messages)


@pytest.mark.asyncio
async def test_assemble_collection_task_handles_missing_collection_gracefully(db_session, caplog):
    task = celery_app.tasks["assemble_collection"]
    with caplog.at_level(logging.WARNING):
        result = task.apply(args=[str(uuid.uuid4())])

    assert result.successful()
    assert any("no such collection" in message for message in caplog.messages)


def test_send_task_publishes_to_broker_without_error():
    async_result = celery_app.send_task("assemble_collection", args=[str(uuid.uuid4())])
    assert async_result.id is not None
