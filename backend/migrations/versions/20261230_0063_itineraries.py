"""Travel itinerary (ADR-0043): a Premium record of trips taken and places visited.

* ``travel_itineraries``: one trip someone took, with its privacy (private, companions,
  connections); soft-deleted by its owner, purged after 30 days.
* ``travel_itinerary_visits``: the places visited in order, each with its point, days, notes.
* ``travel_itinerary_photos``: up to 10 private photos per visit.
* ``travel_itinerary_people``: the companions, who was there, a connection on the app or a typed name.
* Media purpose ``itinerary`` (private storage, signed links). The purpose check is only widened,
  so code running before this release keeps working against the new schema.

Revision ID: 0063
Revises: 0062
Create Date: 2026-12-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0063"
down_revision: str | None = "0062"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_PURPOSES = (
    "post",
    "avatar",
    "message",
    "group_cover",
    "challenge",
    "editorial",
    "editorial_audio",
    "provider",
    "provider_document",
)


def _in(column: str, values: Sequence[str]) -> str:
    return "{} IN ({})".format(column, ", ".join(f"'{v}'" for v in values))


def _check(name: str, column: str, values: Sequence[str]) -> sa.CheckConstraint:
    """``op.f``: ``name`` is final, so the naming convention does not prefix it again."""
    return sa.CheckConstraint(_in(column, values), name=op.f(name))


def _replace_check(table: str, name: str, condition: str) -> None:
    op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {name}")
    op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({condition})")


def upgrade() -> None:
    purposes = _check(
        "ck_media_assets__purpose_enum",
        "purpose",
        [
            "post",
            "avatar",
            "message",
            "group_cover",
            "challenge",
            "editorial",
            "editorial_audio",
            "provider",
            "provider_document",
            "itinerary",
        ],
    )
    _replace_check("media_assets", "ck_media_assets__purpose_enum", str(purposes.sqltext))
    op.create_table(
        "travel_itineraries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("owner_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=True),
        sa.Column("end_date", sa.Date(), nullable=True),
        sa.Column("privacy", sa.Text(), server_default=sa.text("'private'"), nullable=False),
        sa.Column("source_trip_id", sa.Uuid(), nullable=True),
        sa.Column("version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        _check(
            "ck_travel_itineraries__privacy_enum",
            "privacy",
            ["private", "companions", "connections"],
        ),
        sa.CheckConstraint(
            "char_length(title) BETWEEN 1 AND 100", name=op.f("ck_travel_itineraries__title_length")
        ),
        sa.CheckConstraint(
            "start_date IS NULL OR end_date IS NULL OR start_date <= end_date",
            name=op.f("ck_travel_itineraries__dates_order"),
        ),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["users.id"],
            name="fk_travel_itineraries__owner_id__users",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["source_trip_id"],
            ["trips.id"],
            name="fk_travel_itineraries__source_trip_id__trips",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_travel_itineraries"),
    )
    op.create_index(
        "ix_travel_itineraries__owner",
        "travel_itineraries",
        ["owner_id", sa.text("created_at DESC")],
    )
    op.create_index(
        "ix_travel_itineraries__source_trip_id", "travel_itineraries", ["source_trip_id"]
    )

    op.create_table(
        "travel_itinerary_visits",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("itinerary_id", sa.Uuid(), nullable=False),
        sa.Column("sort_order", sa.SmallInteger(), nullable=False),
        sa.Column("place_id", sa.Uuid(), nullable=True),
        sa.Column("destination_id", sa.Uuid(), nullable=True),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lng", sa.Float(), nullable=False),
        sa.Column("label", sa.Text(), nullable=True),
        sa.Column("arrived_on", sa.Date(), nullable=True),
        sa.Column("left_on", sa.Date(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180",
            name=op.f("ck_travel_itinerary_visits__point_range"),
        ),
        sa.CheckConstraint(
            "arrived_on IS NULL OR left_on IS NULL OR arrived_on <= left_on",
            name=op.f("ck_travel_itinerary_visits__dates_order"),
        ),
        sa.CheckConstraint(
            "char_length(label) <= 80", name=op.f("ck_travel_itinerary_visits__label_length")
        ),
        sa.CheckConstraint(
            "char_length(notes) <= 2000", name=op.f("ck_travel_itinerary_visits__notes_length")
        ),
        sa.ForeignKeyConstraint(
            ["itinerary_id"],
            ["travel_itineraries.id"],
            name="fk_travel_itinerary_visits__itinerary_id__travel_itineraries",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["place_id"],
            ["places.id"],
            name="fk_travel_itinerary_visits__place_id__places",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["destination_id"],
            ["destinations.id"],
            name="fk_travel_itinerary_visits__destination_id__destinations",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_travel_itinerary_visits"),
    )
    op.create_index(
        "ix_travel_itinerary_visits__itinerary_order",
        "travel_itinerary_visits",
        ["itinerary_id", "sort_order"],
    )

    op.create_table(
        "travel_itinerary_photos",
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("media_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            ["travel_itinerary_visits.id"],
            name="fk_travel_itinerary_photos__visit_id__travel_itinerary_visits",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["media_id"],
            ["media_assets.id"],
            name="fk_travel_itinerary_photos__media_id__media_assets",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("visit_id", "media_id", name="pk_travel_itinerary_photos"),
        sa.UniqueConstraint("media_id", name="uq_travel_itinerary_photos__media_id"),
    )

    op.create_table(
        "travel_itinerary_people",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("visit_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.CheckConstraint(
            "(user_id IS NULL) <> (name IS NULL)",
            name=op.f("ck_travel_itinerary_people__user_or_name"),
        ),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 20",
            name=op.f("ck_travel_itinerary_people__name_length"),
        ),
        sa.ForeignKeyConstraint(
            ["visit_id"],
            ["travel_itinerary_visits.id"],
            name="fk_travel_itinerary_people__visit_id__travel_itinerary_visits",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_travel_itinerary_people__user_id__users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_travel_itinerary_people"),
        sa.UniqueConstraint(
            "visit_id", "user_id", name="uq_travel_itinerary_people__visit_id_user_id"
        ),
    )
    op.create_index("ix_travel_itinerary_people__user_id", "travel_itinerary_people", ["user_id"])


def downgrade() -> None:
    op.drop_table("travel_itinerary_people")
    op.drop_table("travel_itinerary_photos")
    op.drop_table("travel_itinerary_visits")
    op.drop_table("travel_itineraries")
    op.execute("DELETE FROM media_assets WHERE purpose = 'itinerary'")
    _replace_check("media_assets", "ck_media_assets__purpose_enum", _in("purpose", _OLD_PURPOSES))
