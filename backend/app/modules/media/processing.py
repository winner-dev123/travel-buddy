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

Audio tour narration (GUIDE-005) is checked the same way: MP4/M4A files as above, and MP3 files
frame by frame (MPEG audio Layer III only). An MP3 keeps exactly its audio frames: ID3/APE tags and
anything else around or between them is dropped, and the length is counted from the frames.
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
    if data.startswith(b"ID3") or _frame(data, 0) is not None:
        return "audio/mpeg"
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


def process_audio(raw: bytes, *, max_ms: int = MAX_AUDIO_MS) -> ProcessedAudio:
    """Checks an MP4/M4A voice clip (or tour narration, up to ``max_ms``) and blanks its metadata
    (DM-017, ADR-0040)."""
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
    if duration_ms > max_ms + _AUDIO_SLACK_MS:
        raise RejectedMediaError("too_large")
    return ProcessedAudio(data=bytes(data), duration_ms=min(duration_ms, max_ms))


# Audio tour narration (GUIDE-005): one stop lasts up to 30 minutes.
MAX_NARRATION_MS = 30 * 60 * 1000
# MPEG audio Layer III bitrates (kbit/s) by bitrate index: MPEG-1, then MPEG-2/2.5.
_MP3_BITRATES = (
    (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),
    (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160),
)
_MP3_SAMPLE_RATES = {
    3: (44_100, 48_000, 32_000),
    2: (22_050, 24_000, 16_000),
    0: (11_025, 12_000, 8_000),
}


def _frame(data: bytes | bytearray, at: int) -> tuple[int, int, int] | None:
    """The MP3 frame header at ``at``: (frame length, samples, sample rate), or ``None``."""
    if len(data) - at < 4 or data[at] != 0xFF or data[at + 1] & 0xE0 != 0xE0:
        return None
    version = (data[at + 1] >> 3) & 0x03  # 3: MPEG-1, 2: MPEG-2, 0: MPEG-2.5, 1: reserved
    layer = (data[at + 1] >> 1) & 0x03  # 1: Layer III
    bitrate_index = data[at + 2] >> 4
    rate_index = (data[at + 2] >> 2) & 0x03
    padding = (data[at + 2] >> 1) & 0x01
    if version == 1 or layer != 1 or bitrate_index in (0, 15) or rate_index == 3:
        return None
    bitrate = _MP3_BITRATES[0 if version == 3 else 1][bitrate_index] * 1000
    sample_rate = _MP3_SAMPLE_RATES[version][rate_index]
    samples = 1152 if version == 3 else 576
    length = samples // 8 * bitrate // sample_rate + padding
    return length, samples, sample_rate


def _id3v2_size(data: bytes, at: int) -> int:
    """Length of an ID3v2 tag at ``at`` (header, synchsafe size, optional footer), else 0."""
    if data[at : at + 3] != b"ID3" or len(data) - at < 10:
        return 0
    size = 0
    for byte in data[at + 6 : at + 10]:
        if byte & 0x80:
            raise RejectedMediaError("processing_failed")
        size = (size << 7) | byte
    footer = 10 if data[at + 5] & 0x10 else 0
    return 10 + size + footer


def process_mp3(raw: bytes, *, max_ms: int = MAX_NARRATION_MS) -> ProcessedAudio:
    """Keeps only the MPEG audio frames of an MP3 (tags and anything else are dropped) and counts
    its real length. Trailing tags (ID3v1, APE, Lyrics) are what may follow the last frame."""
    at = 0
    while (tag := _id3v2_size(raw, at)) > 0:
        at += tag
    frames: list[bytes] = []
    samples_total = 0
    rate: int | None = None
    while at < len(raw):
        header = _frame(raw, at)
        if header is None:
            break
        length, samples, sample_rate = header
        if at + length > len(raw):
            break  # a truncated last frame is dropped
        if rate is None:
            rate = sample_rate
        elif sample_rate != rate:
            raise RejectedMediaError("processing_failed")
        frames.append(raw[at : at + length])
        samples_total += samples
        at += length
    rest = raw[at:]
    # Only tags may follow the frames: never a second stream or another file appended.
    if rest and not rest.startswith((b"TAG", b"APETAGEX", b"LYRICSBEGIN", b"ID3")):
        raise RejectedMediaError("type_mismatch")
    if rate is None or len(frames) < 2:
        raise RejectedMediaError("processing_failed")
    duration_ms = samples_total * 1000 // rate
    if duration_ms > max_ms + _AUDIO_SLACK_MS:
        raise RejectedMediaError("too_large")
    return ProcessedAudio(data=b"".join(frames), duration_ms=min(duration_ms, max_ms))
