import logging
import tempfile
import uuid
from pathlib import Path

import img2pdf
import ocrmypdf
from sqlalchemy import select

from app.celery_app import celery_app
from app.db_sync import SyncSessionLocal
from app.models.collection import Collection, CollectionStatus
from app.models.page import Page
from app.storage import pdf_path

logger = logging.getLogger(__name__)


@celery_app.task(name="assemble_collection")
def assemble_collection(collection_id: str) -> None:
    with SyncSessionLocal() as session:
        collection = session.get(Collection, uuid.UUID(collection_id))
        if collection is None:
            logger.warning("assemble_collection: no such collection %s", collection_id)
            return
        logger.info(
            "assemble_collection: received collection %s (%s), status=%s",
            collection.id,
            collection.name,
            collection.status,
        )

        try:
            pages = (
                session.execute(
                    select(Page)
                    .where(Page.collection_id == collection.id)
                    .order_by(Page.sequence_number)
                )
                .scalars()
                .all()
            )

            output_path = pdf_path(collection.id)
            output_path.parent.mkdir(parents=True, exist_ok=True)
            # One PDF page per upload: ignore extra frames (e.g. multi-picture
            # JPEGs) and invalid EXIF orientation values from cameras.
            raw_pdf = img2pdf.convert(
                [page.image_path for page in pages],
                rotation=img2pdf.Rotation.ifvalid,
                first_frame_only=True,
            )

            # OCR to a temp file in the same directory, then atomically replace
            # the final path, so the download endpoint can never see a partial
            # or failed PDF. TemporaryDirectory removes leftovers if OCR raises.
            with tempfile.TemporaryDirectory(dir=output_path.parent) as tmpdir:
                raw_path = Path(tmpdir) / "raw.pdf"
                raw_path.write_bytes(raw_pdf)
                ocr_path = Path(tmpdir) / "ocr.pdf"

                ocrmypdf.ocr(
                    raw_path,
                    ocr_path,
                    deskew=True,
                    clean=True,
                    rotate_pages=True,
                    optimize=1,
                )
                ocr_path.replace(output_path)

            collection.status = CollectionStatus.DONE
            session.commit()
        except Exception as exc:
            logger.exception("assemble_collection: failed for collection %s", collection_id)
            session.rollback()
            collection.status = CollectionStatus.ERROR
            collection.error_reason = str(exc)[:500]
            session.commit()
            raise
