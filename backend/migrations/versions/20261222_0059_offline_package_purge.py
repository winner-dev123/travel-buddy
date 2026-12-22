"""Offline packs: when a retired version's files were deleted from storage.

* ``offline_packages.files_purged_at``: set by the daily ``offline.retired_files_cleanup`` job once
  a retired version's files are gone (its newer version has been out for a week). Purged versions
  are no longer downloadable; their rows stay for licenses and history.

Revision ID: 0059
Revises: 0058
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0059"
down_revision: str | None = "0058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "offline_packages",
        sa.Column("files_purged_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("offline_packages", "files_purged_at")
