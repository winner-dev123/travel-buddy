"""Voice room tables (ADR-0039). Private to the voice_rooms module.

The audio itself never touches these tables or the API: it flows through LiveKit. Rows record
which rooms are live in a group and who is in them, as LiveKit reports it (webhooks).
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Index, Text, Uuid, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, enum_check
from app.core.ids import uuid7
from app.modules.voice_rooms.domain import END_REASONS, STATUSES, TITLE_MAX


class VoiceRoom(Base):
    __tablename__ = "voice_rooms"
    __table_args__ = (
        enum_check("status", STATUSES, "status_enum"),
        enum_check("ended_reason", END_REASONS, "ended_reason_enum"),
        CheckConstraint(f"char_length(title) BETWEEN 1 AND {TITLE_MAX}", name="title_length"),
        CheckConstraint("(status = 'ended') = (ended_at IS NOT NULL)", name="ended_at_status"),
        Index(
            "ix_voice_rooms__group_id_live", "group_id", postgresql_where=text("status = 'live'")
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid7)
    group_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("travel_groups.id", ondelete="CASCADE")
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    title: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default=text("'live'"))
    ended_reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # Last join or leave: an empty room ends EMPTY_GRACE after it.
    last_activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class VoiceRoomParticipant(Base):
    """Who is in a room now (``left_at`` null) or was. One row per person and room."""

    __tablename__ = "voice_room_participants"
    __table_args__ = (
        Index(
            "ix_voice_room_participants__user_id_present",
            "user_id",
            postgresql_where=text("left_at IS NULL"),
        ),
    )

    room_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("voice_rooms.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    left_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
