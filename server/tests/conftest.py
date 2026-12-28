import io
import shutil

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from PIL import Image, ImageDraw, ImageFont
from sqlalchemy.ext.asyncio import AsyncSession

from app import storage
from app.db import Base, SessionLocal, engine, get_db
from app.main import app
from app.models import Collection, Page  # noqa: F401  (registers tables on Base.metadata)

# Running assembly for real needs the system binaries Dockerfile.worker installs.
requires_ocr_toolchain = pytest.mark.skipif(
    not all(shutil.which(binary) for binary in ("tesseract", "unpaper", "qpdf")),
    reason="requires tesseract, unpaper, and qpdf on PATH",
)


@pytest.fixture(autouse=True)
def _isolate_storage(monkeypatch, tmp_path):
    monkeypatch.setattr(storage, "DATA_DIR", tmp_path)


def text_jpeg_bytes(text: str) -> bytes:
    image = Image.new("RGB", (600, 200), color=(255, 255, 255))
    font = ImageFont.load_default(size=60)
    ImageDraw.Draw(image).text((20, 60), text, fill=(0, 0, 0), font=font)
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG")
    return buffer.getvalue()


def jpeg_bytes(**save_options) -> bytes:
    buffer = io.BytesIO()
    options = {"format": "JPEG", **save_options}
    Image.new("RGB", (16, 16), color=(255, 0, 0)).save(buffer, **options)
    return buffer.getvalue()


@pytest_asyncio.fixture
async def db_session():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session: AsyncSession
    async with SessionLocal() as session:
        yield session

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest.fixture
def override_get_db(db_session):
    async def _get_db():
        yield db_session

    app.dependency_overrides[get_db] = _get_db
    yield
    app.dependency_overrides.pop(get_db, None)


@pytest.fixture
async def client(override_get_db):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
