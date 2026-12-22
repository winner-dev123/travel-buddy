"""Small MP4/M4A files built box by box, for voice message tests (DM-017, ADR-0040).

They hold no real AAC samples (the server never decodes audio), only the structure it checks:
``ftyp``, one ``moov`` with ``mvhd`` and its tracks, and an ``mdat``.
"""

from __future__ import annotations

# A place a recorder could write into its metadata: must not survive processing.
LOCATION = b"+38.7139-009.1394/"


def box(kind: bytes, payload: bytes = b"") -> bytes:
    return (8 + len(payload)).to_bytes(4, "big") + kind + payload


def _mvhd(timescale: int, duration: int, version: int) -> bytes:
    if version == 1:
        times = bytes(16) + timescale.to_bytes(4, "big") + duration.to_bytes(8, "big")
    else:
        times = bytes(8) + timescale.to_bytes(4, "big") + duration.to_bytes(4, "big")
    return box(b"mvhd", bytes([version, 0, 0, 0]) + times + bytes(80))


def _track(handler: bytes) -> bytes:
    hdlr = box(b"hdlr", bytes(4) + bytes(4) + handler + bytes(12) + b"Handler\x00")
    media = box(b"mdia", box(b"mdhd", bytes(24)) + hdlr + box(b"minf", box(b"stbl")))
    return box(b"trak", box(b"tkhd", bytes(84)) + media)


def voice_clip(
    seconds: float = 4.0,
    *,
    handlers: tuple[bytes, ...] = (b"soun",),
    brand: bytes = b"M4A ",
    version: int = 0,
    with_location: bool = True,
) -> bytes:
    """An audio-only M4A of ``seconds`` (a video one with ``handlers=(b"soun", b"vide")``)."""
    timescale = 44_100
    metadata = box(b"udta", box(b"\xa9xyz", LOCATION)) if with_location else b""
    moov = box(
        b"moov",
        _mvhd(timescale, round(seconds * timescale), version)
        + b"".join(_track(handler) for handler in handlers)
        + metadata,
    )
    return box(b"ftyp", brand + bytes(4) + b"isomM4A ") + moov + box(b"mdat", bytes(256))


# MPEG-1 Layer III, 128 kbit/s, 44.1 kHz, no CRC, no padding: 417-byte frames of 1152 samples.
_MP3_HEADER = bytes([0xFF, 0xFB, 0x90, 0x44])
MP3_FRAME_BYTES = 144 * 128_000 // 44_100


def mp3_frame(fill: int = 0x55) -> bytes:
    return _MP3_HEADER + bytes([fill]) * (MP3_FRAME_BYTES - 4)


def narration_mp3(seconds: float = 3.0, *, id3: bytes = b"", trailer: bytes = b"") -> bytes:
    """An MP3 of about ``seconds`` (whole frames), optionally wrapped in an ID3v2 tag and
    followed by a trailing tag (``TAG...`` for ID3v1)."""
    frames = max(2, round(seconds * 44_100 / 1152))
    return id3 + mp3_frame() * frames + trailer


def id3v2(payload: bytes) -> bytes:
    """An ID3v2.4 tag holding ``payload`` (its size synchsafe-encoded)."""
    size = len(payload)
    synchsafe = bytes([(size >> 21) & 0x7F, (size >> 14) & 0x7F, (size >> 7) & 0x7F, size & 0x7F])
    return b"ID3\x04\x00\x00" + synchsafe + payload
