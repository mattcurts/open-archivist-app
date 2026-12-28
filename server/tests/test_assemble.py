import io

import pytest
from PIL import Image
from pypdf import PdfReader

import app.tasks  # noqa: F401  (registers assemble_collection on celery_app)
from app import storage
from app.celery_app import celery_app
from app.models import Collection, Page
from app.models.collection import CollectionStatus
from tests.conftest import jpeg_bytes, requires_ocr_toolchain, text_jpeg_bytes


def _write_solid_jpeg(path, color) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    buffer = io.BytesIO()
    Image.new("RGB", (16, 16), color=color).save(buffer, format="JPEG")
    path.write_bytes(buffer.getvalue())


def _write_text_jpeg(path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text_jpeg_bytes(text))


async def _make_collection_with_pages(db_session, colors):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()

    pages = []
    for sequence_number, color in enumerate(colors, start=1):
        path = storage.page_image_path(collection.id, sequence_number, "jpg")
        _write_solid_jpeg(path, color)
        pages.append(
            Page(
                collection_id=collection.id,
                sequence_number=sequence_number,
                image_path=str(path),
                scanned_by="alice",
            )
        )
    db_session.add_all(pages)
    await db_session.commit()
    return collection


@requires_ocr_toolchain
@pytest.mark.asyncio
async def test_assemble_collection_writes_pdf_with_pages_in_order(db_session):
    collection = await _make_collection_with_pages(
        db_session, [(255, 0, 0), (0, 255, 0), (0, 0, 255)]
    )

    task = celery_app.tasks["assemble_collection"]
    result = task.apply(args=[str(collection.id)])

    assert result.successful()

    output_path = storage.pdf_path(collection.id)
    assert output_path.exists()

    reader = PdfReader(str(output_path))
    assert len(reader.pages) == 3


@requires_ocr_toolchain
@pytest.mark.asyncio
async def test_assemble_collection_flips_status_to_done(db_session):
    collection = await _make_collection_with_pages(db_session, [(255, 0, 0)])

    task = celery_app.tasks["assemble_collection"]
    result = task.apply(args=[str(collection.id)])

    assert result.successful()

    await db_session.refresh(collection)
    assert collection.status == CollectionStatus.DONE


@requires_ocr_toolchain
@pytest.mark.asyncio
async def test_assemble_collection_adds_searchable_text_layer(db_session):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()

    path = storage.page_image_path(collection.id, 1, "jpg")
    _write_text_jpeg(path, "HELLO WORLD")
    db_session.add(
        Page(
            collection_id=collection.id, sequence_number=1, image_path=str(path), scanned_by="alice"
        )
    )
    await db_session.commit()

    task = celery_app.tasks["assemble_collection"]
    result = task.apply(args=[str(collection.id)])

    assert result.successful()

    reader = PdfReader(str(storage.pdf_path(collection.id)))
    extracted_text = reader.pages[0].extract_text()
    assert "HELLO" in extracted_text.upper()


@pytest.mark.asyncio
async def test_assemble_collection_marks_error_on_failure(db_session):
    collection = Collection(name="Family Album", created_by="alice")
    db_session.add(collection)
    await db_session.flush()

    # Deliberately don't write a file at this path - img2pdf raises on a
    # missing/unreadable source image before OCR ever runs.
    missing_path = storage.page_image_path(collection.id, 1, "jpg")
    db_session.add(
        Page(
            collection_id=collection.id,
            sequence_number=1,
            image_path=str(missing_path),
            scanned_by="alice",
        )
    )
    await db_session.commit()

    task = celery_app.tasks["assemble_collection"]
    result = task.apply(args=[str(collection.id)])

    assert result.failed()

    await db_session.refresh(collection)
    assert collection.status == CollectionStatus.ERROR
    assert collection.error_reason
    assert len(collection.error_reason) <= 500
    assert not storage.pdf_path(collection.id).exists()


def _multi_picture_jpeg() -> bytes:
    second_frame = Image.new("RGB", (16, 16), color=(0, 0, 255))
    return jpeg_bytes(save_all=True, append_images=[second_frame], format="MPO")


def _jpeg_with_invalid_exif_orientation() -> bytes:
    exif = Image.Exif()
    exif[0x0112] = 0
    return jpeg_bytes(exif=exif.tobytes())


@requires_ocr_toolchain
@pytest.mark.asyncio
@pytest.mark.parametrize("content", [_jpeg_with_invalid_exif_orientation(), _multi_picture_jpeg()])
async def test_assemble_collection_tolerates_camera_jpeg_quirks(db_session, content):
    collection = await _make_collection_with_pages(db_session, [(255, 0, 0)])
    storage.page_image_path(collection.id, 1, "jpg").write_bytes(content)

    result = celery_app.tasks["assemble_collection"].apply(args=[str(collection.id)])

    assert result.successful()
    assert len(PdfReader(str(storage.pdf_path(collection.id))).pages) == 1
