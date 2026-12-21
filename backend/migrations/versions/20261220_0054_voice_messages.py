"""Voice messages in chats (DM-017, ADR-0040): message kind ``voice``.

A voice message is a message of kind ``voice`` with one voice clip attached (a ``message`` media
asset of type ``audio/mp4``). Voice messages of deleted accounts are tombstoned by the retention
job like text, photos and gifts, so its partial index now covers them too.

Revision ID: 0054
Revises: 0053
Create Date: 2026-12-20
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0054"
down_revision: str | None = "0053"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _check(name: str, column: str, values: Sequence[str]) -> sa.CheckConstraint:
    allowed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({allowed})", name=op.f(name))


def _replace_kinds(kinds: sa.CheckConstraint) -> None:
    op.execute("ALTER TABLE messages DROP CONSTRAINT ck_messages__kind_enum")
    op.execute(
        f"ALTER TABLE messages ADD CONSTRAINT ck_messages__kind_enum CHECK ({kinds.sqltext})"
    )


def _orphaned_index(kinds: str) -> None:
    op.drop_index("ix_messages__orphaned", table_name="messages")
    op.create_index(
        "ix_messages__orphaned",
        "messages",
        ["id"],
        postgresql_where=sa.text(f"sender_id IS NULL AND deleted_at IS NULL AND kind IN ({kinds})"),
    )


def upgrade() -> None:
    _replace_kinds(
        _check(
            "ck_messages__kind_enum",
            "kind",
            ["text", "image", "system", "announcement", "gift", "voice"],
        )
    )
    _orphaned_index("'text', 'image', 'gift', 'voice'")


def downgrade() -> None:
    # A voice message can't be represented without its kind: they are removed with it.
    op.execute("DELETE FROM messages WHERE kind = 'voice'")
    _orphaned_index("'text', 'image', 'gift'")
    # Downgrade text only (the static schema check reads the last `_check` above as current).
    op.execute("ALTER TABLE messages DROP CONSTRAINT ck_messages__kind_enum")
    op.execute(
        "ALTER TABLE messages ADD CONSTRAINT ck_messages__kind_enum CHECK "
        "(kind IN ('text', 'image', 'system', 'announcement', 'gift'))"
    )
