"""Photos of places from Wikimedia Commons (DEST-003, DEST-007).

* ``places.photos_checked_at``: when the place's photos were last read from Commons.
* ``place_photos``: the freely licensed photos found, in order, each with its credit.

Revision ID: 0051
Revises: 0050
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0051"
down_revision: str | None = "0050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("places", sa.Column("photos_checked_at", sa.DateTime(timezone=True)))
    op.create_table(
        "place_photos",
        sa.Column("place_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.Column("file_title", sa.Text(), nullable=False),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("thumb_url", sa.Text(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("author", sa.Text(), nullable=False),
        sa.Column("license", sa.Text(), nullable=False),
        sa.Column("page_url", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.CheckConstraint(
            "position BETWEEN 0 AND 49", name=op.f("ck_place_photos__position_range")
        ),
        sa.CheckConstraint("width > 0 AND height > 0", name=op.f("ck_place_photos__size_positive")),
        sa.ForeignKeyConstraint(
            ["place_id"],
            ["places.id"],
            name="fk_place_photos__place_id__places",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("place_id", "position", name="pk_place_photos"),
    )


def downgrade() -> None:
    op.drop_table("place_photos")
    op.drop_column("places", "photos_checked_at")
