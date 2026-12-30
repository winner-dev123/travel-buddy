"""Typing over HTTP for apps that poll (docs/06 §4.1).

* ``conversation_typing``: who is writing in a conversation right now, a row per person that
  lives a few seconds (``expires_at``), for the apps that poll instead of holding a realtime
  connection (the serverless API has no realtime gateway).

Revision ID: 0064
Revises: 0063
Create Date: 2026-12-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0064"
down_revision: str | None = "0063"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "conversation_typing",
        sa.Column("conversation_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["conversation_id"],
            ["conversations.id"],
            name="fk_conversation_typing__conversation_id__conversations",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_conversation_typing__user_id__users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("conversation_id", "user_id", name="pk_conversation_typing"),
    )
    op.create_index(
        "ix_conversation_typing__user_id", "conversation_typing", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_conversation_typing__user_id", table_name="conversation_typing")
    op.drop_table("conversation_typing")
