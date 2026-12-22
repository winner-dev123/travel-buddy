"""Travel assistant conversations (AI-006) and preference learning (AI-010).

* ``ai_conversations``: a traveller's conversations with the assistant, optionally about one
  destination; deleted 90 days after the last message.
* ``ai_conversation_messages``: the traveller's messages and the assistant's replies (``pending``
  until the job answers), with the catalog place ids a reply refers to.
* ``ai_personalization``: when the traveller last reset what was learned. Whether learning is on
  is the existing ``ai_personalization`` consent.

Revision ID: 0057
Revises: 0056
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0057"
down_revision: str | None = "0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _check(name: str, column: str, values: Sequence[str]) -> sa.CheckConstraint:
    allowed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({allowed})", name=op.f(name))


def _now(column: str, *, nullable: bool = False) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        column, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=nullable
    )


def upgrade() -> None:
    op.create_table(
        "ai_conversations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("destination_id", sa.Uuid(), nullable=True),
        sa.Column("title", sa.Text(), nullable=True),
        _now("created_at"),
        _now("updated_at"),
        sa.CheckConstraint(
            "char_length(title) <= 80", name=op.f("ck_ai_conversations__title_length")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_ai_conversations__user_id__users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["destination_id"],
            ["destinations.id"],
            name="fk_ai_conversations__destination_id__destinations",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_ai_conversations"),
    )
    op.create_index(
        "ix_ai_conversations__user_updated",
        "ai_conversations",
        ["user_id", sa.text("updated_at DESC")],
    )
    op.create_index("ix_ai_conversations__updated_at", "ai_conversations", ["updated_at"])

    op.create_table(
        "ai_conversation_messages",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("role", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), server_default=sa.text("'succeeded'"), nullable=False),
        sa.Column("body", sa.Text(), nullable=True),
        sa.Column(
            "place_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "suggestions",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("error_code", sa.Text(), nullable=True),
        sa.Column("locale", sa.Text(), server_default=sa.text("'en'"), nullable=False),
        sa.Column("generation_id", sa.Uuid(), nullable=True),
        _now("created_at"),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        _check("ck_ai_conversation_messages__role_enum", "role", ["user", "assistant"]),
        _check(
            "ck_ai_conversation_messages__status_enum",
            "status",
            ["pending", "succeeded", "failed"],
        ),
        sa.CheckConstraint(
            "char_length(body) <= 4000", name=op.f("ck_ai_conversation_messages__body_length")
        ),
        sa.ForeignKeyConstraint(
            ["conversation_id"],
            ["ai_conversations.id"],
            name="fk_ai_conversation_messages__conversation_id__ai_conversations",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["generation_id"],
            ["ai_generations.id"],
            name="fk_ai_conversation_messages__generation_id__ai_generations",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_ai_conversation_messages"),
    )
    op.create_index(
        "ix_ai_conversation_messages__conversation_created",
        "ai_conversation_messages",
        ["conversation_id", "created_at"],
    )

    op.create_table(
        "ai_personalization",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("reset_at", sa.DateTime(timezone=True), nullable=True),
        _now("updated_at"),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_ai_personalization__user_id__users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name="pk_ai_personalization"),
    )


def downgrade() -> None:
    op.drop_table("ai_personalization")
    op.drop_index("ix_ai_conversation_messages__conversation_created", "ai_conversation_messages")
    op.drop_table("ai_conversation_messages")
    op.drop_index("ix_ai_conversations__updated_at", "ai_conversations")
    op.drop_index("ix_ai_conversations__user_updated", "ai_conversations")
    op.drop_table("ai_conversations")
