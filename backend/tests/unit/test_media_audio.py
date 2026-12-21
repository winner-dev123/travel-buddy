"""Voice clip checks (DM-017, ADR-0040): sound only, real length, no recorder metadata."""

from __future__ import annotations

import hashlib

import pytest

from app.modules.media.processing import (
    MAX_AUDIO_MS,
    RejectedMediaError,
    process_audio,
    sniff,
    verify,
)
from tests.voice_clips import LOCATION, box, voice_clip

pytestmark = pytest.mark.req("DM-017")


def _reason(data: bytes) -> str:
    with pytest.raises(RejectedMediaError) as rejected:
        process_audio(data)
    return rejected.value.reason


def test_a_sound_only_clip_keeps_its_length_from_the_file() -> None:
    clip = voice_clip(4.5)
    processed = process_audio(clip)
    assert processed.duration_ms == 4500
    assert len(processed.data) == len(clip)  # nothing moved: every offset stays valid


def test_the_movie_header_can_be_version_1() -> None:
    assert process_audio(voice_clip(12, version=1)).duration_ms == 12_000


def test_recorder_metadata_is_blanked_in_place() -> None:
    clip = voice_clip()
    assert LOCATION in clip
    assert b"udta" in clip
    processed = process_audio(clip).data
    assert LOCATION not in processed
    assert b"udta" not in processed
    assert b"free" in processed


def test_metadata_beside_the_movie_is_blanked_too() -> None:
    clip = voice_clip(with_location=False) + box(b"meta", LOCATION)
    assert LOCATION not in process_audio(clip).data


def test_a_clip_with_video_is_not_a_voice_message() -> None:
    assert _reason(voice_clip(handlers=(b"soun", b"vide"))) == "type_mismatch"
    assert _reason(voice_clip(handlers=(b"vide",))) == "type_mismatch"


def test_longer_than_three_minutes_is_refused() -> None:
    assert process_audio(voice_clip(180.4)).duration_ms == MAX_AUDIO_MS  # recorder rounding
    assert _reason(voice_clip(200)) == "too_large"


@pytest.mark.parametrize(
    "data",
    [
        b"\xff\xd8\xff\xe0" + bytes(100),  # a JPEG
        box(b"moov") + box(b"mdat"),  # no ftyp first
    ],
)
def test_other_files_are_refused(data: bytes) -> None:
    assert _reason(data) == "type_mismatch"


@pytest.mark.parametrize(
    "data",
    [
        voice_clip()[:-10],  # cut short: the mdat claims more than is there
        box(b"ftyp", b"M4A " + bytes(4)) + box(b"mdat", bytes(8)),  # no movie
        box(b"ftyp", b"M4A " + bytes(4)) + box(b"moov", box(b"trak")) + box(b"mdat"),  # no mvhd
        voice_clip(0),
    ],
)
def test_broken_clips_fail_processing(data: bytes) -> None:
    assert _reason(data) == "processing_failed"


def test_android_recordings_with_a_generic_brand_pass_the_type_check() -> None:
    clip = voice_clip(brand=b"isom")
    assert sniff(clip) == "video/mp4"
    verify(
        clip,
        declared_type="audio/mp4",
        declared_bytes=len(clip),
        declared_sha256=hashlib.sha256(clip).hexdigest(),
    )
    assert sniff(voice_clip()) == "audio/mp4"


def test_a_photo_declared_as_a_voice_clip_is_refused() -> None:
    jpeg = b"\xff\xd8\xff\xe0" + bytes(100)
    with pytest.raises(RejectedMediaError) as rejected:
        verify(
            jpeg,
            declared_type="audio/mp4",
            declared_bytes=len(jpeg),
            declared_sha256=hashlib.sha256(jpeg).hexdigest(),
        )
    assert rejected.value.reason == "type_mismatch"
