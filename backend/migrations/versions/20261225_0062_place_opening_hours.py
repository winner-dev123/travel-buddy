"""Opening hours of places from OpenStreetMap (DEST-003).

* ``place_opening_hours``: a place's opening hours, website and phone as published on
  OpenStreetMap, found through the place's Wikidata item on first view and kept two weeks.

Revision ID: 0062
Revises: 0061
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0062"
down_revision: str | None = "0061"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "place_opening_hours",
        sa.Column("place_id", sa.Uuid(), nullable=False),
        sa.Column("opening_hours", sa.Text(), nullable=True),
        sa.Column("website", sa.Text(), nullable=True),
        sa.Column("phone", sa.Text(), nullable=True),
        sa.Column("osm_element", sa.Text(), nullable=True),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["place_id"],
            ["places.id"],
            name="fk_place_opening_hours__place_id__places",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("place_id", name="pk_place_opening_hours"),
    )


def downgrade() -> None:
    op.drop_table("place_opening_hours")
