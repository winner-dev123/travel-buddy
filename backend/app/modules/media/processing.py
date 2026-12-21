"""Image and voice clip checks (pure). POST-004, T-MED-01/02, DM-017.

Every image is decoded and re-encoded, which drops EXIF/GPS and any polyglot payload; orientation
is applied first so stripping the EXIF orientation tag doesn't rotate photos. Decompression bombs
are refused by Pillow's pixel limit.

Voice clips (ADR-0040) can't be re-encoded without an audio codec on the server, so their MP4
container is checked box by box instead: it must hold sound tracks only (no video or other data
hidden in a "voice message"), its real length comes from the file rather than from the phone, and
the boxes that carry metadata (``udta``, ``meta``, ``uuid``) are turned into zero-filled ``free``
padding of the same size, so no recorder metadata (a location, a device name) reaches the
listener while every offset in the file stays valid.
"""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_PIXELS = 50_000_000
VARIANT_WIDTHS = (1600, 800, 320)
WEBP_QUALITY = 82


class RejectedMediaError(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def sniff(data: bytes) -> str | None:
    """MIME type from magic bytes, or ``None`` when unrecognized."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[4:8] == b"ftyp":
        brand = data[8:12]
        if brand in (b"heic", b"heix", b"mif1", b"msf1"):
            return "image/heic"
        if brand == b"qt  ":
            return "video/quicktime"
        if brand in (b"M4A ", b"M4B "):
            return "audio/mp4"
        return "video/mp4"
    return None


def verify(data: bytes, *, declared_type: str, declared_bytes: int, declared_sha256: str) -> None:
    if len(data) > declared_bytes:
        raise RejectedMediaError("too_large")
    if len(data) != declared_bytes or hashlib.sha256(data).hexdigest() != declared_sha256:
        raise RejectedMediaError("hash_mismatch")
    found = sniff(data)
    # Android labels its audio-only recordings with a generic MP4 brand ("isom", "mp42"): a
    # voice clip only needs to be an MP4 here; process_audio then checks it holds sound only.
    if declared_type == "audio/mp4" and found == "video/mp4":
        return
    if found != declared_type:
        raise RejectedMediaError("type_mismatch")


@dataclass(frozen=True, slots=True)
class Variant:
    width: int
    height: int
    data: bytes


@dataclass(frozen=True, slots=True)
class ProcessedImage:
    width: int
    height: int
    variants: list[Variant]  # largest first


def process_image(data: bytes) -> ProcessedImage:
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    try:
        with Image.open(io.BytesIO(data)) as opened:
            opened.load()
            image = ImageOps.exif_transpose(opened)
            if image.mode not in ("RGB", "RGBA"):
                has_alpha = "A" in image.getbands() or "transparency" in image.info
                image = image.convert("RGBA" if has_alpha else "RGB")
            width, height = image.size
            variants: list[Variant] = []
            for target in sorted({min(w, width) for w in VARIANT_WIDTHS}, reverse=True):
                scaled_height = max(1, round(height * target / width))
                resized = (
                    image
                    if target == width
                    else image.resize((target, scaled_height), Image.Resampling.LANCZOS)
                )
                buffer = io.BytesIO()
                # No exif/icc arguments: the output carries pixels only.
                resized.save(buffer, "WEBP", quality=WEBP_QUALITY, method=4)
                variants.append(Variant(target, scaled_height, buffer.getvalue()))
    except Image.DecompressionBombError as exc:
        raise RejectedMediaError("too_large") from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise RejectedMediaError("processing_failed") from exc
    return ProcessedImage(width=width, height=height, variants=variants)


# DM-017: a voice message lasts up to three minutes (a second of slack for the recorder's rounding).
MAX_AUDIO_MS = 180_000
_AUDIO_SLACK_MS = 1_000
# Boxes that carry metadata rather than sound: blanked into `free` padding of the same size.
_METADATA_BOXES = frozenset({b"udta", b"meta", b"uuid"})
_CONTAINERS = frozenset({b"moov", b"trak", b"mdia", b"minf", b"stbl", b"edts", b"dinf"})


@dataclass(frozen=True, slots=True)
class ProcessedAudio:
    data: bytes
    duration_ms: int


def _boxes(data: bytearray, start: int, end: int) -> list[tuple[bytes, int, int, int]]:
    """The boxes between ``start`` and ``end``: (type, offset, header size, total size)."""
    boxes: list[tuple[bytes, int, int, int]] = []
    at = start
    while at < end:
        if end - at < 8:
            raise RejectedMediaError("processing_failed")
        size = int.from_bytes(data[at : at + 4], "big")
        kind = bytes(data[at + 4 : at + 8])
        header = 8
        if size == 1:  # 64-bit size
            if end - at < 16:
                raise RejectedMediaError("processing_failed")
            size = int.from_bytes(data[at + 8 : at + 16], "big")
            header = 16
        elif size == 0:  # runs to the end of its parent
            size = end - at
        if size < header or at + size > end:
            raise RejectedMediaError("processing_failed")
        boxes.append((kind, at, header, size))
        at += size
    return boxes


def _blank_metadata(data: bytearray, boxes: list[tuple[bytes, int, int, int]]) -> None:
    """Metadata boxes become zero-filled ``free`` boxes of the same size: players skip them,
    nothing they held stays in the file, and no offset moves."""
    for kind, at, header, size in boxes:
        if kind in _METADATA_BOXES:
            data[at + 4 : at + 8] = b"free"
            data[at + header : at + size] = bytes(size - header)


def _duration_ms(data: bytearray, at: int, header: int, size: int) -> int:
    """From the movie header (``mvhd``): its own length, whatever the phone declared."""
    body = at + header
    version = data[body] if size > header else None
    if version == 0 and size - header >= 20:
        timescale = int.from_bytes(data[body + 12 : body + 16], "big")
        duration = int.from_bytes(data[body + 16 : body + 20], "big")
    elif version == 1 and size - header >= 32:
        timescale = int.from_bytes(data[body + 20 : body + 24], "big")
        duration = int.from_bytes(data[body + 24 : body + 32], "big")
    else:
        raise RejectedMediaError("processing_failed")
    if timescale == 0:
        raise RejectedMediaError("processing_failed")
    return duration * 1000 // timescale


def _handlers(data: bytearray, at: int, end: int, parent: bytes) -> list[bytes]:
    """The media handler type (``soun``, ``vide``, ...) under ``at..end``: the ``hdlr`` of each
    ``mdia`` (QuickTime's data handlers in ``minf`` say how data is referenced, not what it is)."""
    found: list[bytes] = []
    boxes = _boxes(data, at, end)
    _blank_metadata(data, boxes)
    for kind, start, header, size in boxes:
        if kind == b"hdlr" and parent == b"mdia":
            body = start + header
            if size - header < 12:
                raise RejectedMediaError("processing_failed")
            found.append(bytes(data[body + 8 : body + 12]))
        elif kind in _CONTAINERS:
            found += _handlers(data, start + header, start + size, kind)
    return found


def process_audio(raw: bytes) -> ProcessedAudio:
    """Checks an MP4/M4A voice clip and blanks its metadata (DM-017, ADR-0040)."""
    if raw[4:8] != b"ftyp":
        raise RejectedMediaError("type_mismatch")
    data = bytearray(raw)
    top = _boxes(data, 0, len(data))
    movies = [box for box in top if box[0] == b"moov"]
    if len(movies) != 1 or not any(box[0] == b"mdat" for box in top):
        raise RejectedMediaError("processing_failed")
    _blank_metadata(data, top)
    _kind, at, header, size = movies[0]
    children = _boxes(data, at + header, at + size)
    _blank_metadata(data, children)
    headers = [box for box in children if box[0] == b"mvhd"]
    tracks = [box for box in children if box[0] == b"trak"]
    if len(headers) != 1 or not tracks:
        raise RejectedMediaError("processing_failed")
    for _kind, start, track_header, track_size in tracks:
        handlers = _handlers(data, start + track_header, start + track_size, b"trak")
        # A track with a handler other than sound (video, subtitles, hint) isn't a voice clip.
        if not handlers or any(handler != b"soun" for handler in handlers):
            raise RejectedMediaError("type_mismatch")
    duration_ms = _duration_ms(data, *headers[0][1:])
    if duration_ms <= 0:
        raise RejectedMediaError("processing_failed")
    if duration_ms > MAX_AUDIO_MS + _AUDIO_SLACK_MS:
        raise RejectedMediaError("too_large")
    return ProcessedAudio(data=bytes(data), duration_ms=min(duration_ms, MAX_AUDIO_MS))
