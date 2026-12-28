import os
import uuid
from pathlib import Path

DATA_DIR = Path(os.environ.get("DATA_DIR", "data"))


def page_image_path(collection_id: uuid.UUID, sequence_number: int, extension: str) -> Path:
    return DATA_DIR / str(collection_id) / f"{sequence_number}.{extension}"


def save_page_image(
    collection_id: uuid.UUID, sequence_number: int, extension: str, content: bytes
) -> Path:
    path = page_image_path(collection_id, sequence_number, extension)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return path


def pdf_path(collection_id: uuid.UUID) -> Path:
    return DATA_DIR / str(collection_id) / "output.pdf"
