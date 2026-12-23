"""Smaller Commons photos for the apps (ADR-0038).

Commons serves its thumbnails in the file's own format: a PNG lead image stays PNG, which made one
1280 px cover weigh 1.7 MB. Photos passed through the API are re-encoded as WebP at the width the
client asked for (every supported app and browser decodes WebP), dropping metadata on the way. An
image that can't be decoded, or that would only grow, is passed through as it came.
"""

from __future__ import annotations

import io
import logging
from typing import Final, Literal

from PIL import Image, UnidentifiedImageError

logger = logging.getLogger(__name__)

PhotoSize = Literal["small", "medium", "large"]

# The widest edge each size is sent at. `small` is Commons' own ~330 px thumbnail; `medium` fills a
# phone-wide card on a high-density screen; `large` is the photo viewer.
MAX_WIDTH: Final[dict[str, int]] = {"small": 330, "medium": 960, "large": 1280}
WEBP_QUALITY: Final = 78
# Larger sources than this are not decoded here (Commons thumbnails are far smaller).
_MAX_PIXELS: Final = 6_000_000


def compact_photo(body: bytes, media_type: str, size: PhotoSize) -> tuple[bytes, str]:
    """``body`` as WebP no wider than ``size`` allows; the original when that isn't smaller."""
    max_width = MAX_WIDTH[size]
    try:
        with Image.open(io.BytesIO(body)) as image:
            if image.width * image.height > _MAX_PIXELS:
                return body, media_type
            image.load()
            frame: Image.Image = image
            if frame.width > max_width:
                height = max(1, round(frame.height * max_width / frame.width))
                frame = frame.resize((max_width, height), Image.Resampling.LANCZOS)
            if frame.mode not in ("RGB", "RGBA"):
                frame = frame.convert("RGBA" if "A" in frame.getbands() else "RGB")
            out = io.BytesIO()
            frame.save(out, format="WEBP", quality=WEBP_QUALITY, method=4)
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as exc:
        logger.warning("photo not re-encoded: %s", type(exc).__name__)
        return body, media_type
    compact = out.getvalue()
    if len(compact) >= len(body):
        return body, media_type
    return compact, "image/webp"
