"""Group voice rooms (ADR-0039).

* ``voice_rooms``: rooms started in a travel group, live or ended.
* ``voice_room_participants``: who is in a room, as LiveKit reports it.
* Notification type ``voice_room_started``.

Revision ID: 0053
Revises: 0052
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0053"
down_revision: str | None = "0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NOTIFICATION_TYPES = (
    "connection_request",
    "connection_accepted",
    "new_message",
    "group_invitation",
    "group_announcement",
    "challenge_started",
    "challenge_result",
    "post_reaction",
    "post_comment",
    "new_follower",
    "follow_request",
    "moderation_notice",
    "subscription_notice",
    "ai_generation_ready",
    "data_export_ready",
    "provider_invitation",
    "provider_application",
    "provider_inquiry",
    "provider_inquiry_update",
    "provider_review",
)


def _check(name: str, column: str, values: Sequence[str]) -> sa.CheckConstraint:
    allowed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({allowed})", name=op.f(name))


def _replace(table: str, name: str, check: sa.CheckConstraint) -> None:
    op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {name}")
    op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({check.sqltext})")


def _restore(table: str, name: str, column: str, values: Sequence[str]) -> None:
    """Downgrade only: put back an enum constraint's previous values."""
    allowed = ", ".join(f"'{v}'" for v in values)
    op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {name}")
    op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({column} IN ({allowed}))")


def upgrade() -> None:
    op.create_table(
        "voice_rooms",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("group_id", sa.Uuid(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), server_default=sa.text("'live'"), nullable=False),
        sa.Column("ended_reason", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("last_activity_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        _check("ck_voice_rooms__status_enum", "status", ["live", "ended"]),
        _check(
            "ck_voice_rooms__ended_reason_enum",
            "ended_reason",
            ["ended_by_member", "empty", "finished", "member_access"],
        ),
        sa.CheckConstraint(
            "char_length(title) BETWEEN 1 AND 60", name=op.f("ck_voice_rooms__title_length")
        ),
        sa.CheckConstraint(
            "(status = 'ended') = (ended_at IS NOT NULL)",
            name=op.f("ck_voice_rooms__ended_at_status"),
        ),
        sa.ForeignKeyConstraint(
            ["group_id"],
            ["travel_groups.id"],
            name="fk_voice_rooms__group_id__travel_groups",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name="fk_voice_rooms__created_by__users",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_voice_rooms"),
    )
    op.create_index(
        "ix_voice_rooms__group_id_live",
        "voice_rooms",
        ["group_id"],
        postgresql_where=sa.text("status = 'live'"),
    )
    op.create_table(
        "voice_room_participants",
        sa.Column("room_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("joined_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("left_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["room_id"],
            ["voice_rooms.id"],
            name="fk_voice_room_participants__room_id__voice_rooms",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_voice_room_participants__user_id__users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("room_id", "user_id", name="pk_voice_room_participants"),
    )
    op.create_index(
        "ix_voice_room_participants__user_id_present",
        "voice_room_participants",
        ["user_id"],
        postgresql_where=sa.text("left_at IS NULL"),
    )
    _replace(
        "notifications",
        "ck_notifications__type_enum",
        _check(
            "ck_notifications__type_enum",
            "type",
            [
                "connection_request",
                "connection_accepted",
                "new_message",
                "group_invitation",
                "group_announcement",
                "challenge_started",
                "challenge_result",
                "post_reaction",
                "post_comment",
                "new_follower",
                "follow_request",
                "moderation_notice",
                "subscription_notice",
                "ai_generation_ready",
                "data_export_ready",
                "provider_invitation",
                "provider_application",
                "provider_inquiry",
                "provider_inquiry_update",
                "provider_review",
                "voice_room_started",
            ],
        ),
    )


def downgrade() -> None:
    op.execute("DELETE FROM notifications WHERE type = 'voice_room_started'")
    _restore("notifications", "ck_notifications__type_enum", "type", _NOTIFICATION_TYPES)
    op.drop_index("ix_voice_room_participants__user_id_present", "voice_room_participants")
    op.drop_table("voice_room_participants")
    op.drop_index("ix_voice_rooms__group_id_live", "voice_rooms")
    op.drop_table("voice_rooms")
