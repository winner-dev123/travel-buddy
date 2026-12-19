"""Public request/response models (mirror contracts/openapi/openapi.yaml component schemas)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.modules.profiles.schemas import UserSummary
from app.modules.voice_rooms.domain import TITLE_MAX


class _Model(BaseModel):
    model_config = ConfigDict(frozen=True)


class CreateVoiceRoomRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    title: str = Field(min_length=1, max_length=TITLE_MAX)

    @field_validator("title")
    @classmethod
    def _clean(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not cleaned:
            raise ValueError("title must not be blank")
        return cleaned


class VoiceRoomParticipantOut(_Model):
    user: UserSummary
    joined_at: datetime
    # On one of the seats (talking); otherwise listening in the waiting queue.
    seated: bool


class VoiceRoomOut(_Model):
    id: uuid.UUID
    group_id: uuid.UUID
    title: str
    status: Literal["live", "ended"]
    created_by: UserSummary | None
    created_at: datetime
    ended_at: datetime | None
    participants: list[VoiceRoomParticipantOut]
    seats: int
    max_participants: int
    can_end: bool


class VoiceRoomList(_Model):
    items: list[VoiceRoomOut]


class VoiceRoomJoin(_Model):
    room: VoiceRoomOut
    server_url: str
    token: str
    can_speak: bool
    expires_at: datetime
