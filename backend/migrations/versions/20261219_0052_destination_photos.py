"""Photos of destinations from Wikimedia Commons (DEST-007, ADR-0038).

* ``destinations.photos_checked_at``: when the destination's photos were last read from Commons.
* ``destination_photos``: the freely licensed photos found, in order, each with its credit.

The catalogue's Wikidata items (``destinations.wikidata_id``) are written by the catalogue seeder
and the world loader, not here.

Revision ID: 0052
Revises: 0051
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0052"
down_revision: str | None = "0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("destinations", sa.Column("photos_checked_at", sa.DateTime(timezone=True)))
    op.create_table(
        "destination_photos",
        sa.Column("destination_id", sa.Uuid(), nullable=False),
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
            "position BETWEEN 0 AND 49", name=op.f("ck_destination_photos__position_range")
        ),
        sa.CheckConstraint(
            "width > 0 AND height > 0", name=op.f("ck_destination_photos__size_positive")
        ),
        sa.ForeignKeyConstraint(
            ["destination_id"],
            ["destinations.id"],
            name="fk_destination_photos__destination_id__destinations",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("destination_id", "position", name="pk_destination_photos"),
    )


def downgrade() -> None:
    op.drop_table("destination_photos")
    op.drop_column("destinations", "photos_checked_at")
