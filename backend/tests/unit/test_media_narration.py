"""Audio tour narration checks (GUIDE-005): MP3 frames only, real length, no tags."""

from __future__ import annotations

import hashlib

import pytest

from app.modules.media.processing import (
    MAX_NARRATION_MS,
    RejectedMediaError,
    process_audio,
    process_mp3,
    sniff,
    verify,
)
from app.modules.media.service import AUDIO_MAX_BYTES, LIMITS, PRIVATE_PURPOSES
from tests.voice_clips import LOCATION, MP3_FRAME_BYTES, id3v2, mp3_frame, narration_mp3, voice_clip

pytestmark = pytest.mark.req("GUIDE-005")


def _reason(data: bytes) -> str:
    with pytest.raises(RejectedMediaError) as rejected:
        process_mp3(data)
    return rejected.value.reason


def test_mp3_is_recognized_with_or_without_an_id3_tag() -> None:
    assert sniff(narration_mp3()) == "audio/mpeg"
    assert sniff(narration_mp3(id3=id3v2(b"TIT2 title"))) == "audio/mpeg"
    # JPEG also starts with 0xFF: it stays a JPEG.
    assert sniff(b"\xff\xd8\xff\xe0" + bytes(20)) == "image/jpeg"


def test_an_mp3_keeps_only_its_frames_and_its_length_from_the_file() -> None:
    plain = narration_mp3(10)
    tagged = narration_mp3(10, id3=id3v2(b"GEO " + LOCATION), trailer=b"TAG" + bytes(125))
    processed = process_mp3(tagged)
    assert processed.data == plain  # tags gone, every audio frame kept byte for byte
    assert LOCATION not in processed.data
    frames = len(plain) // MP3_FRAME_BYTES
    assert processed.duration_ms == frames * 1152 * 1000 // 44_100


def test_mp3_with_something_else_appended_is_refused() -> None:
    assert _reason(narration_mp3() + b"PK\x03\x04 a zip file") == "type_mismatch"


def test_too_short_or_not_mp3_is_refused() -> None:
    assert _reason(mp3_frame()) == "processing_failed"
    assert _reason(b"\x00" * 1000) == "type_mismatch"
    # A bad synchsafe size in the ID3 header.
    assert _reason(b"ID3\x04\x00\x00\x80\x00\x00\x00" + narration_mp3()) == "processing_failed"


def test_narration_can_last_thirty_minutes() -> None:
    long = narration_mp3(MAX_NARRATION_MS / 1000 - 5)
    assert process_mp3(long).duration_ms <= MAX_NARRATION_MS
    assert _reason(narration_mp3(MAX_NARRATION_MS / 1000 + 10)) == "too_large"
    # The same limit for M4A narration, while voice clips stay at three minutes.
    assert process_audio(voice_clip(600), max_ms=MAX_NARRATION_MS).duration_ms == 600_000
    with pytest.raises(RejectedMediaError):
        process_audio(voice_clip(600))


def test_declared_mp3_must_be_an_mp3() -> None:
    data = narration_mp3()
    digest = hashlib.sha256(data).hexdigest()
    verify(data, declared_type="audio/mpeg", declared_bytes=len(data), declared_sha256=digest)
    clip = voice_clip()
    with pytest.raises(RejectedMediaError):
        verify(
            clip,
            declared_type="audio/mpeg",
            declared_bytes=len(clip),
            declared_sha256=hashlib.sha256(clip).hexdigest(),
        )


def test_editorial_audio_is_private_narration_up_to_60_mb() -> None:
    allowed, _, _ = LIMITS["editorial_audio"]
    assert allowed == {"audio/mpeg", "audio/mp4"}
    assert AUDIO_MAX_BYTES["editorial_audio"] == 60 * 1024 * 1024
    assert "editorial_audio" in PRIVATE_PURPOSES
    # Members' voice clips stay M4A only.
    assert LIMITS["message"][0] >= {"audio/mp4"}
    assert "audio/mpeg" not in LIMITS["message"][0]
