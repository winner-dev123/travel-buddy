"""Travel itinerary tables (ADR-0043). Private to the itineraries module.

Named ``travel_itinerar…`` to keep them apart from a planned trip's ``itinerary_days`` and
``itinerary_items`` (trips module): these record trips already taken, place by place.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    PrimaryKeyConstraint,
    SmallInteger,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, enum_check
from app.core.ids import uuid7

PRIVACY = ("private", "companions", "connections")


class TravelItinerary(Base):
    """One trip someone took. ``deleted_at``: deleted by its owner, purged after 30 days."""

    __tablename__ = "travel_itineraries"
    __table_args__ = (
        enum_check("privacy", PRIVACY, "privacy_enum"),
        CheckConstraint("char_length(title) BETWEEN 1 AND 100", name="title_length"),
        CheckConstraint(
            "start_date IS NULL OR end_date IS NULL OR start_date <= end_date", name="dates_order"
        ),
        Index("ix_travel_itineraries__owner", "owner_id", text("created_at DESC")),
        Index("ix_travel_itineraries__source_trip_id", "source_trip_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid7)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(Text)
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    privacy: Mapped[str] = mapped_column(Text, server_default=text("'private'"))
    # The planned trip it was made from ("Add to my itinerary"); the trip may go, the record stays.
    source_trip_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("trips.id", ondelete="SET NULL")
    )
    version: Mapped[int] = mapped_column(Integer, server_default=text("1"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TravelItineraryVisit(Base):
    """A place visited during the trip, in order. Its point is always stored: the catalog
    place's, the destination's centre, or a pin the traveller dropped (rounded to ~110 m)."""

    __tablename__ = "travel_itinerary_visits"
    __table_args__ = (
        CheckConstraint("lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180", name="point_range"),
        CheckConstraint(
            "arrived_on IS NULL OR left_on IS NULL OR arrived_on <= left_on", name="dates_order"
        ),
        CheckConstraint("char_length(label) <= 80", name="label_length"),
        CheckConstraint("char_length(notes) <= 2000", name="notes_length"),
        Index("ix_travel_itinerary_visits__itinerary_order", "itinerary_id", "sort_order"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid7)
    itinerary_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("travel_itineraries.id", ondelete="CASCADE"), nullable=False
    )
    sort_order: Mapped[int] = mapped_column(SmallInteger)
    place_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("places.id", ondelete="SET NULL")
    )
    destination_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("destinations.id", ondelete="SET NULL")
    )
    lat: Mapped[float] = mapped_column(Float)
    lng: Mapped[float] = mapped_column(Float)
    label: Mapped[str | None] = mapped_column(Text)
    arrived_on: Mapped[date | None] = mapped_column(Date)
    left_on: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TravelItineraryPhoto(Base):
    """A photo of a visit (at most 10), private media of the owner, in the owner's order."""

    __tablename__ = "travel_itinerary_photos"
    __table_args__ = (
        PrimaryKeyConstraint("visit_id", "media_id"),
        UniqueConstraint("media_id"),
    )

    visit_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("travel_itinerary_visits.id", ondelete="CASCADE"), nullable=False
    )
    media_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("media_assets.id", ondelete="CASCADE"), nullable=False
    )
    position: Mapped[int] = mapped_column(SmallInteger)


class TravelItineraryCompanion(Base):
    """Who was there: a connection on the app (``user_id``) or a name typed in, never both."""

    __tablename__ = "travel_itinerary_people"
    __table_args__ = (
        CheckConstraint("(user_id IS NULL) <> (name IS NULL)", name="user_or_name"),
        CheckConstraint("char_length(name) BETWEEN 1 AND 20", name="name_length"),
        UniqueConstraint("visit_id", "user_id"),
        Index("ix_travel_itinerary_people__user_id", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid7)
    visit_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("travel_itinerary_visits.id", ondelete="CASCADE"), nullable=False
    )
    # A companion who deletes their account is taken off the visit.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE")
    )
    name: Mapped[str | None] = mapped_column(Text)
    position: Mapped[int] = mapped_column(SmallInteger)
