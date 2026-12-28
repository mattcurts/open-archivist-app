import logging
import re
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app import storage
from app.celery_app import celery_app
from app.db import get_db
from app.images import image_extension
from app.models.collection import Collection, CollectionStatus
from app.models.page import Page
from app.schemas.collection import (
    CollectionCreate,
    CollectionDetailOut,
    CollectionOut,
    DoneRequest,
    Nickname,
    PageOut,
    ReorderRequest,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/collections")

MAX_UPLOAD_BYTES = 25 * 1024 * 1024

DbSession = Annotated[AsyncSession, Depends(get_db)]


async def _get_collection(
    db: AsyncSession, collection_id: uuid.UUID, *, for_update: bool = False
) -> Collection:
    query = select(Collection).where(Collection.id == collection_id)
    if for_update:
        query = query.with_for_update()
    collection = (await db.execute(query)).scalar_one_or_none()
    if collection is None:
        raise HTTPException(status_code=404, detail="Collection not found")
    return collection


async def _lock_open_collection(db: AsyncSession, collection_id: uuid.UUID) -> Collection:
    """Lock the collection's row until commit, requiring that it is still open.

    Every mutation of an open collection goes through this lock, so uploads,
    reorders and "mark done" on the same collection are serialized.
    """
    collection = await _get_collection(db, collection_id, for_update=True)
    if collection.status != CollectionStatus.OPEN:
        raise HTTPException(status_code=409, detail="Collection is not open")
    return collection


async def _list_pages(db: AsyncSession, collection_id: uuid.UUID) -> list[Page]:
    result = await db.execute(
        select(Page).where(Page.collection_id == collection_id).order_by(Page.sequence_number)
    )
    return list(result.scalars().all())


@router.post("", response_model=CollectionOut, status_code=201)
async def create_collection(payload: CollectionCreate, db: DbSession) -> Collection:
    collection = Collection(name=payload.name, created_by=payload.created_by)
    db.add(collection)
    await db.commit()
    await db.refresh(collection)
    return collection


@router.get("", response_model=list[CollectionOut])
async def list_collections(
    db: DbSession, status: CollectionStatus | None = CollectionStatus.OPEN
) -> list[Collection]:
    query = select(Collection)
    if status is not None:
        query = query.where(Collection.status == status)
    result = await db.execute(query.order_by(Collection.created_at))
    return list(result.scalars().all())


@router.get("/{collection_id}", response_model=CollectionDetailOut)
async def get_collection(collection_id: uuid.UUID, db: DbSession) -> CollectionDetailOut:
    collection = await _get_collection(db, collection_id)
    return CollectionDetailOut(
        **CollectionOut.model_validate(collection).model_dump(),
        pages=await _list_pages(db, collection_id),
    )


@router.post("/{collection_id}/pages", response_model=PageOut, status_code=201)
async def upload_page(
    collection_id: uuid.UUID,
    scanned_by: Annotated[Nickname, Form()],
    image: Annotated[UploadFile, File()],
    db: DbSession,
) -> Page:
    if not (image.content_type or "").startswith("image/"):
        raise HTTPException(status_code=415, detail="Only image uploads are supported")

    content = await image.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Image exceeds the 25MB upload limit")
    try:
        extension = await run_in_threadpool(image_extension, content)
    except ValueError as exc:
        raise HTTPException(status_code=415, detail=str(exc)) from exc

    await _lock_open_collection(db, collection_id)

    # Safe from races only because the collection row is locked until commit.
    next_sequence_number = (
        await db.execute(
            select(func.coalesce(func.max(Page.sequence_number), 0) + 1).where(
                Page.collection_id == collection_id
            )
        )
    ).scalar_one()

    path = await run_in_threadpool(
        storage.save_page_image, collection_id, next_sequence_number, extension, content
    )

    page = Page(
        collection_id=collection_id,
        sequence_number=next_sequence_number,
        image_path=str(path),
        scanned_by=scanned_by,
    )
    db.add(page)
    await db.commit()
    await db.refresh(page)
    return page


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "collection"


@router.get("/{collection_id}/pdf")
async def download_collection_pdf(collection_id: uuid.UUID, db: DbSession) -> FileResponse:
    collection = await _get_collection(db, collection_id)
    if collection.status != CollectionStatus.DONE:
        raise HTTPException(status_code=409, detail="Collection is not done yet")

    path = storage.pdf_path(collection_id)
    if not path.exists():
        raise HTTPException(status_code=500, detail="Assembled PDF is missing")

    return FileResponse(
        path, media_type="application/pdf", filename=f"{_slugify(collection.name)}.pdf"
    )


@router.patch("/{collection_id}/pages/order", response_model=list[PageOut])
async def reorder_pages(
    collection_id: uuid.UUID, payload: ReorderRequest, db: DbSession
) -> list[Page]:
    await _lock_open_collection(db, collection_id)
    existing_pages = {page.id: page for page in await _list_pages(db, collection_id)}

    submitted_ids = {update.page_id for update in payload.pages}
    if submitted_ids != set(existing_pages):
        raise HTTPException(
            status_code=422,
            detail="Reorder must include exactly the collection's current pages, no more or fewer",
        )

    submitted_sequence_numbers = sorted(update.sequence_number for update in payload.pages)
    if submitted_sequence_numbers != list(range(1, len(existing_pages) + 1)):
        raise HTTPException(
            status_code=422,
            detail="sequence_number values must be a permutation of 1..N with no gaps or duplicates",
        )

    # Two-phase update dodges the (collection_id, sequence_number) unique constraint:
    # a naive in-place update can collide mid-batch (e.g. swapping sequence 1 and 2).
    for update in payload.pages:
        existing_pages[update.page_id].sequence_number = -update.sequence_number
    await db.flush()
    for update in payload.pages:
        existing_pages[update.page_id].sequence_number = update.sequence_number
    await db.commit()

    return await _list_pages(db, collection_id)


@router.post("/{collection_id}/done", response_model=CollectionOut)
async def mark_collection_done(
    collection_id: uuid.UUID, payload: DoneRequest, db: DbSession
) -> Collection:
    collection = await _lock_open_collection(db, collection_id)

    page_count = await db.execute(
        select(func.count(Page.id)).where(Page.collection_id == collection_id)
    )
    if page_count.scalar_one() == 0:
        raise HTTPException(status_code=409, detail="Collection has no pages to assemble")

    collection.status = CollectionStatus.PROCESSING
    collection.closed_by = payload.closed_by
    collection.closed_at = datetime.now(UTC).replace(tzinfo=None)
    # Commit before enqueueing so the worker can never see the collection as open.
    await db.commit()

    try:
        await run_in_threadpool(
            celery_app.send_task, "assemble_collection", args=[str(collection_id)]
        )
    except Exception as exc:
        # No job was queued, so reopen rather than leave it "processing" forever.
        logger.exception("Could not enqueue assembly for collection %s", collection_id)
        collection.status = CollectionStatus.OPEN
        collection.closed_by = None
        collection.closed_at = None
        await db.commit()
        raise HTTPException(
            status_code=503, detail="Could not queue the PDF assembly, please try again"
        ) from exc

    await db.refresh(collection)
    return collection
