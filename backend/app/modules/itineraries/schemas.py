"""Travel itinerary API shapes (contract ``Itinerary``, ``ItinerarySummary``, inputs; ADR-0043)."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.pagination import PageInfo
from app.modules.destinations.schemas import DestinationSummary, PlaceSummary
from app.modules.media.schemas import MediaRef
from app.modules.profiles.schemas import UserSummary

Privacy = Literal["private", "companions", "connections"]
Role = Literal["owner", "viewer"]

MAX_PHOTOS = 10
MAX_COMPANIONS = 20
COMPANION_NAME_MAX = 20


class _Request(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _Response(BaseModel):
    model_config = ConfigDict(frozen=True)


def _dates_in_order(first: date | None, last: date | None, what: str) -> None:
    if first is not None and last is not None and first > last:
        raise ValueError(f"{what} must be on or before the last day")


class VisitPoint(BaseModel):
    """A visited point: a catalog place, a destination's centre or a dropped pin (~110 m)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class CreateItineraryRequest(_Request):
    title: str = Field(min_length=1, max_length=100)
    start_date: date | None = None
    end_date: date | None = None
    privacy: Privacy = "private"

    @model_validator(mode="after")
    def _dates(self) -> Self:
        _dates_in_order(self.start_date, self.end_date, "start_date")
        return self


class UpdateItineraryRequest(_Request):
    title: str | None = Field(default=None, min_length=1, max_length=100)
    start_date: date | None = None
    end_date: date | None = None
    privacy: Privacy | None = None


class FromTripRequest(_Request):
    trip_id: uuid.UUID


class VisitInput(_Request):
    """Where: a catalog place, a destination or a point (at least one); a place or destination
    gives the point when none is sent."""

    place_id: uuid.UUID | None = None
    destination_id: uuid.UUID | None = None
    location: VisitPoint | None = None
    label: str | None = Field(default=None, max_length=80)
    arrived_on: date | None = None
    left_on: date | None = None
    notes: str | None = Field(default=None, max_length=2000)
    # 0 = first; absent = after the last visit.
    position: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _where(self) -> Self:
        if self.place_id is None and self.destination_id is None and self.location is None:
            raise ValueError("send place_id, destination_id or location")
        _dates_in_order(self.arrived_on, self.left_on, "arrived_on")
        return self


class CompanionInput(_Request):
    """A connection on the app (``user_id``) or the name of someone who isn't (``name``)."""

    user_id: uuid.UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=COMPANION_NAME_MAX)

    @model_validator(mode="after")
    def _one(self) -> Self:
        if (self.user_id is None) == (self.name is None):
            raise ValueError("send either user_id or name")
        if self.name is not None and not self.name.strip():
            raise ValueError("name must not be blank")
        return self


class VisitPatch(_Request):
    place_id: uuid.UUID | None = None
    destination_id: uuid.UUID | None = None
    location: VisitPoint | None = None
    label: str | None = Field(default=None, max_length=80)
    arrived_on: date | None = None
    left_on: date | None = None
    notes: str | None = Field(default=None, max_length=2000)
    # Replace the photos (in this order) or the companions.
    photo_ids: list[uuid.UUID] | None = Field(default=None, max_length=MAX_PHOTOS)
    companions: list[CompanionInput] | None = Field(default=None, max_length=MAX_COMPANIONS)


class ReorderVisitsRequest(_Request):
    visit_ids: list[uuid.UUID] = Field(max_length=200)


class ItineraryCompanionOut(_Response):
    user: UserSummary | None
    name: str | None


class ItineraryVisitOut(_Response):
    id: uuid.UUID
    position: int
    name: str | None
    label: str | None
    location: VisitPoint
    place: PlaceSummary | None
    destination: DestinationSummary | None
    arrived_on: date | None
    left_on: date | None
    nights: int | None
    notes: str | None
    photos: list[MediaRef]
    companions: list[ItineraryCompanionOut]
    updated_at: datetime


class ItineraryOut(_Response):
    id: uuid.UUID
    owner: UserSummary
    role: Role
    title: str
    start_date: date | None
    end_date: date | None
    privacy: Privacy
    source_trip_id: uuid.UUID | None
    visits: list[ItineraryVisitOut]
    version: int
    created_at: datetime
    updated_at: datetime


class ItineraryStop(_Response):
    """A visit as the overview map shows it."""

    id: uuid.UUID
    position: int
    name: str | None
    location: VisitPoint


class ItinerarySummary(_Response):
    id: uuid.UUID
    owner: UserSummary
    role: Role
    title: str
    start_date: date | None
    end_date: date | None
    privacy: Privacy
    stops: list[ItineraryStop]
    cover: MediaRef | None
    updated_at: datetime


class ItinerarySummaryPage(_Response):
    data: list[ItinerarySummary]
    page: PageInfo
