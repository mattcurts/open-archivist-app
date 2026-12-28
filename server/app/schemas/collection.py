import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.models.collection import CollectionStatus
from app.models.page import PageStatus

CollectionName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
Nickname = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class CollectionCreate(BaseModel):
    name: CollectionName
    created_by: Nickname


class CollectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    status: CollectionStatus
    created_by: str
    created_at: datetime
    closed_by: str | None
    closed_at: datetime | None
    error_reason: str | None


class PageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    collection_id: uuid.UUID
    sequence_number: int
    image_path: str
    status: PageStatus
    scanned_by: str
    created_at: datetime


class CollectionDetailOut(CollectionOut):
    pages: list[PageOut]


class PageOrderUpdate(BaseModel):
    page_id: uuid.UUID
    sequence_number: int


class ReorderRequest(BaseModel):
    pages: list[PageOrderUpdate]


class DoneRequest(BaseModel):
    closed_by: Nickname
