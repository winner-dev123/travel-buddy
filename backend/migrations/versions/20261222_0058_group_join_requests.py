"""Public and unlisted groups with join requests (GRP-004, GRP-006).

* ``group_join_requests``: people outside a ``request_to_join`` group asking to join; one pending
  request per person and group.
* ``ix_travel_groups__public_destination``: public groups listed on their destination.
* Notification type ``group_join_request`` (a request arrived; it was approved or declined).

Revision ID: 0058
Revises: 0057
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0058"
down_revision: str | None = "0057"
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
    "voice_room_started",
)


def _check(name: str, column: str, values: Sequence[str]) -> sa.CheckConstraint:
    """``op.f``: ``name`` is final, so the naming convention does not prefix it again."""
    allowed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({allowed})", name=op.f(name))


def _types(check: sa.CheckConstraint) -> None:
    op.execute("ALTER TABLE notifications DROP CONSTRAINT ck_notifications__type_enum")
    op.execute(
        f"ALTER TABLE notifications ADD CONSTRAINT ck_notifications__type_enum CHECK ({check.sqltext})"
    )


def upgrade() -> None:
    op.create_table(
        "group_join_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("group_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), server_default=sa.text("'pending'"), nullable=False),
        sa.Column("reviewed_by", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        _check(
            "ck_group_join_requests__status_enum",
            "status",
            ["pending", "approved", "rejected", "cancelled"],
        ),
        sa.CheckConstraint(
            "message IS NULL OR char_length(message) <= 300",
            name=op.f("ck_group_join_requests__message_length"),
        ),
        sa.ForeignKeyConstraint(
            ["group_id"],
            ["travel_groups.id"],
            name="fk_group_join_requests__group_id__travel_groups",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_group_join_requests__user_id__users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["reviewed_by"],
            ["users.id"],
            name="fk_group_join_requests__reviewed_by__users",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_group_join_requests"),
    )
    op.create_index(
        "uq_group_join_requests__pending",
        "group_join_requests",
        ["group_id", "user_id"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )
    op.create_index("ix_group_join_requests__user_id", "group_join_requests", ["user_id"])
    op.create_index(
        "ix_travel_groups__public_destination",
        "travel_groups",
        ["primary_destination_id"],
        postgresql_where=sa.text("visibility = 'public' AND status = 'active'"),
    )
    _types(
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
                "group_join_request",
            ],
        )
    )


def downgrade() -> None:
    op.execute("DELETE FROM notifications WHERE type = 'group_join_request'")
    _types(_check("ck_notifications__type_enum", "type", _NOTIFICATION_TYPES))
    op.drop_index("ix_travel_groups__public_destination", "travel_groups")
    op.drop_index("ix_group_join_requests__user_id", "group_join_requests")
    op.drop_index("uq_group_join_requests__pending", "group_join_requests")
    op.drop_table("group_join_requests")
