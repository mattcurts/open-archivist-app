import io

from PIL import Image

_EXTENSIONS = {"JPEG": "jpg", "MPO": "jpg", "PNG": "png"}


def image_extension(content: bytes) -> str:
    """Return the file extension for a JPEG or PNG, raising ValueError otherwise.

    The type comes from the bytes, never from the client's filename or
    Content-Type, and the image is fully decoded so that a truncated upload is
    rejected here rather than failing the whole book at assembly time.
    """
    try:
        with Image.open(io.BytesIO(content), formats=["JPEG", "PNG"]) as image:
            image.load()
            return _EXTENSIONS[image.format]
    except (OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise ValueError("Not a readable JPEG or PNG image") from exc
