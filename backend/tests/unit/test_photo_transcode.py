"""Commons photos re-encoded for the apps (app/modules/destinations/photo_transcode.py)."""

from __future__ import annotations

import io
import random

from PIL import Image

from app.modules.destinations.photo_transcode import MAX_WIDTH, compact_photo


def _noisy(width: int, height: int, fmt: str, mode: str = "RGB") -> bytes:
    """A photo-like image (noise doesn't compress away, like real photos)."""
    rng = random.Random(7)  # noqa: S311 - test pixels, not secrets
    image = Image.frombytes(
        mode, (width, height), bytes(rng.getrandbits(8) for _ in range(width * height * len(mode)))
    )
    out = io.BytesIO()
    image.save(out, format=fmt)
    return out.getvalue()


def test_a_png_lead_photo_becomes_a_much_smaller_webp_at_the_asked_width() -> None:
    png = _noisy(1280, 720, "PNG")
    body, media_type = compact_photo(png, "image/png", "medium")
    assert media_type == "image/webp"
    assert len(body) < len(png) / 2
    with Image.open(io.BytesIO(body)) as image:
        assert image.format == "WEBP"
        assert image.size == (MAX_WIDTH["medium"], 540)


def test_large_keeps_the_width_and_transparency_survives() -> None:
    png = _noisy(1000, 400, "PNG", mode="RGBA")
    body, media_type = compact_photo(png, "image/png", "large")
    assert media_type == "image/webp"
    with Image.open(io.BytesIO(body)) as image:
        assert image.size == (1000, 400)
        assert image.mode == "RGBA"


def test_what_cannot_be_decoded_or_would_grow_is_passed_through() -> None:
    assert compact_photo(b"not an image", "image/jpeg", "small") == (b"not an image", "image/jpeg")
    tiny = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(tiny, format="WEBP", quality=10)
    assert compact_photo(tiny.getvalue(), "image/webp", "small") == (tiny.getvalue(), "image/webp")
