"""Public response models (mirror contracts/openapi/openapi.yaml destination schemas)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.media.schemas import MediaAttribution, MediaRef

DestinationKindName = Literal["country", "admin_region", "city", "district", "neighborhood", "area"]
ContinentName = Literal[
    "africa",
    "asia",
    "europe",
    "middle_east",
    "north_america",
    "central_america_caribbean",
    "south_america",
    "oceania",
]


class _Model(BaseModel):
    model_config = ConfigDict(frozen=True)


class GeoPoint(_Model):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)


class DestinationSummary(_Model):
    id: uuid.UUID
    kind: DestinationKindName
    slug: str
    path: str
    name: str
    country_code: str
    country_name: str | None
    # First-level region of a gazetteer town ("São Paulo" for Campinas), for telling namesakes
    # apart; absent for editorial destinations (ADR-0035).
    region_name: str | None = None
    # In the editorial directory: listed by GET /v1/destinations and children, eligible for
    # indexing and sitemaps. Gazetteer towns are not until an editor lists them (ADR-0035).
    listed: bool
    continent: ContinentName
    tagline: str | None
    cover: MediaRef | None = None  # editorial media with verified rights (DEST-007)


class AdminDestination(DestinationSummary):
    """Contract ``AdminDestination``: a catalog row for content staff (DEST-004, DEST-007).
    ``cover`` shows only a publishable cover; ``cover_media_id`` is what is set."""

    status: Literal["active", "hidden"]
    is_featured: bool
    cover_media_id: uuid.UUID | None
    updated_at: datetime


class Destination(DestinationSummary):
    parent_id: uuid.UUID | None
    ancestors: list[DestinationSummary]
    centroid: GeoPoint
    time_zone: str
    is_featured: bool
    has_children: bool
    has_guides: bool


PlaceCategoryName = Literal[
    "attraction",
    "restaurant",
    "cafe",
    "bar",
    "museum",
    "beach",
    "trail",
    "viewpoint",
    "park",
    "market",
    "lodging",
    "transit_hub",
    "other",
]


class PlaceSummary(_Model):
    id: uuid.UUID
    name: str
    category: PlaceCategoryName
    destination_id: uuid.UUID
    location: GeoPoint


class PlaceAttribution(_Model):
    provider: str
    license: str
    text: str
    url: str | None


class Place(PlaceSummary):
    address: dict[str, str] | None  # only the published parts (line1, locality, ...)
    attributes: dict[str, Any]
    data_freshness_at: datetime
    data_stale: bool
    attribution: PlaceAttribution
    status: Literal["active", "closed_permanently"]


class PlacePhoto(_Model):
    """A freely licensed photo of a place, served by Wikimedia Commons, with its credit."""

    url: str
    thumb_url: str
    width: int
    height: int
    description: str | None
    attribution: MediaAttribution


class PlacePhotoList(_Model):
    items: list[PlacePhoto]


class Suggestion(_Model):
    """One search-as-you-type result (ADR-0035): a destination, or a tourist place together
    with the destination it is in."""

    type: Literal["destination", "place"]
    destination: DestinationSummary
    place: PlaceSummary | None = None
