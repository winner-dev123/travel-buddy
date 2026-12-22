"""Guide and audio tour shapes (contract ``GuideSummary``, ``Guide``, ``AudioTourSummary``,
``AudioTour``) and the authored section format they are validated against."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal, Self

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from app.modules.billing.schemas import QuotaStatusOut
from app.modules.destinations.schemas import DestinationSummary, PlaceSummary
from app.modules.media.schemas import MediaRef, NarrationAsset

Tier = Literal["free", "premium", "purchasable"]


class FaqItem(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    question: str = Field(min_length=1, max_length=300)
    answer_markdown: str = Field(min_length=1, max_length=4000)


class GuideSection(BaseModel):
    """One authored section; ``faq`` sections carry structured ``faq_items`` (GUIDE-006)."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(min_length=1, max_length=60)
    kind: Literal["prose", "faq"] = "prose"
    heading: str = Field(min_length=1, max_length=200)
    body_markdown: str = Field(default="", max_length=20_000)
    place_ids: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    faq_items: list[FaqItem] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def _shape(self) -> Self:
        if self.kind == "faq" and not self.faq_items:
            raise ValueError("faq sections need faq_items")
        if self.kind == "prose" and not self.body_markdown.strip():
            raise ValueError("prose sections need body_markdown")
        if self.kind == "prose" and self.faq_items:
            raise ValueError("only faq sections have faq_items")
        return self


class _Out(BaseModel):
    model_config = ConfigDict(frozen=True)


class GuideSummary(_Out):
    id: uuid.UUID
    destination_id: uuid.UUID
    locale: str
    title: str
    summary: str
    tier: Tier
    entitled: bool
    product_id: uuid.UUID | None
    version: int
    published_at: datetime


class GuideSummaryList(_Out):
    data: list[GuideSummary]


class Guide(_Out):
    id: uuid.UUID
    destination: DestinationSummary
    locale: str
    title: str
    summary: str
    sections: list[GuideSection]
    tier: Tier
    version: int
    content_license: str
    attribution: str | None
    published_at: datetime
    updated_at: datetime


class AudioTourSummary(_Out):
    id: uuid.UUID
    destination_id: uuid.UUID
    locale: str
    title: str
    description: str
    tier: Tier
    entitled: bool
    total_duration_s: int
    stop_count: int
    version: int


class AudioTourSummaryList(_Out):
    data: list[AudioTourSummary]


class AudioTourStop(_Out):
    id: uuid.UUID
    sort_order: int
    place: PlaceSummary
    title: str
    audio: MediaRef
    transcript: str | None
    trigger_radius_m: int
    duration_s: int


class AudioTour(_Out):
    id: uuid.UUID
    destination: DestinationSummary
    locale: str
    title: str
    description: str
    tier: Tier
    version: int
    total_duration_s: int
    stops: list[AudioTourStop]
    content_license: str


PackageKind = Literal["guide", "audio_tour", "map_region", "bundle"]


class OfflinePackageSummary(_Out):
    id: uuid.UUID
    destination_id: uuid.UUID
    locale: str
    kind: PackageKind
    version: int
    total_bytes: int
    tier: Tier
    entitled: bool
    min_app_version: str
    license_expires_at: datetime | None
    published_at: datetime


class OfflinePackageList(_Out):
    data: list[OfflinePackageSummary]


class DownloadInfo(_Out):
    base_url: str
    expires_at: datetime


class LicenseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device_id: str = Field(min_length=8, max_length=128)


class OfflinePackageLicenseOut(_Out):
    id: uuid.UUID
    package_id: uuid.UUID
    device_id: str
    granted_at: datetime
    expires_at: datetime | None
    # Kept as the exact signed dict: re-serializing could change the signed bytes.
    manifest: dict[str, Any]
    download: DownloadInfo
    quota: QuotaStatusOut


class OfflinePackageLicenseSummary(_Out):
    id: uuid.UUID
    package: OfflinePackageSummary
    device_id: str
    granted_at: datetime
    expires_at: datetime | None


class OfflineLicenseList(_Out):
    data: list[OfflinePackageLicenseSummary]


# ─────────────────────────────── staff authoring (contract ``Admin*``) ───────────────────────────

ContentStatus = Literal["draft", "published", "retired"]
_SLUG = r"^[a-z0-9]+(-[a-z0-9]+)*$"
_LOCALE = r"^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$"


class AdminGuide(_Out):
    id: uuid.UUID
    destination_id: uuid.UUID
    slug: str
    locale: str
    version: int
    status: ContentStatus
    title: str
    summary: str
    sections: list[GuideSection]
    tier: Tier
    product_id: uuid.UUID | None
    content_license: str
    attribution: str | None
    rights_expire_at: datetime | None
    published_at: datetime | None
    updated_at: datetime


class AdminGuideList(_Out):
    data: list[AdminGuide]


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AdminGuideCreate(_In):
    destination_id: uuid.UUID
    slug: str = Field(min_length=2, max_length=80, pattern=_SLUG)
    locale: str = Field(max_length=35, pattern=_LOCALE)
    title: str = Field(min_length=1, max_length=200)
    summary: str = Field(default="", max_length=1000)
    sections: list[GuideSection] = Field(default_factory=list, max_length=60)
    tier: Tier = "free"
    product_id: uuid.UUID | None = None
    content_license: str = Field(min_length=1, max_length=200)
    attribution: str | None = Field(default=None, max_length=300)
    rights_expire_at: AwareDatetime | None = None


class AdminGuideUpdate(_In):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=1000)
    sections: list[GuideSection] | None = Field(default=None, max_length=60)
    tier: Tier | None = None
    product_id: uuid.UUID | None = None
    content_license: str | None = Field(default=None, min_length=1, max_length=200)
    attribution: str | None = Field(default=None, max_length=300)
    rights_expire_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def _not_empty(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("send at least one field")
        for name in ("title", "summary", "sections", "tier", "content_license"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} can't be null")
        return self


class AdminAudioTourStop(_Out):
    id: uuid.UUID
    sort_order: int
    place_id: uuid.UUID
    place: PlaceSummary | None
    title: str
    transcript: str | None
    trigger_radius_m: int
    duration_s: int
    audio: NarrationAsset | None


class AdminAudioTour(_Out):
    id: uuid.UUID
    destination_id: uuid.UUID
    guide_id: uuid.UUID | None
    slug: str
    locale: str
    version: int
    status: ContentStatus
    title: str
    description: str
    tier: Tier
    product_id: uuid.UUID | None
    content_license: str
    rights_expire_at: datetime | None
    published_at: datetime | None
    updated_at: datetime
    total_duration_s: int
    stops: list[AdminAudioTourStop]


class AdminAudioTourList(_Out):
    data: list[AdminAudioTour]


class AdminAudioTourCreate(_In):
    destination_id: uuid.UUID
    slug: str = Field(min_length=2, max_length=80, pattern=_SLUG)
    locale: str = Field(max_length=35, pattern=_LOCALE)
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    tier: Tier = "free"
    product_id: uuid.UUID | None = None
    guide_id: uuid.UUID | None = None
    content_license: str = Field(min_length=1, max_length=200)
    rights_expire_at: AwareDatetime | None = None


class AdminAudioTourUpdate(_In):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    tier: Tier | None = None
    product_id: uuid.UUID | None = None
    guide_id: uuid.UUID | None = None
    content_license: str | None = Field(default=None, min_length=1, max_length=200)
    rights_expire_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def _not_empty(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("send at least one field")
        for name in ("title", "description", "tier", "content_license"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} can't be null")
        return self


# Geofence bounds for authoring: below 20 m phone GPS can't tell inside from outside; above 500 m
# a stop would trigger from the next street over (the table allows 10..1000 for imported content).
MIN_TRIGGER_RADIUS_M = 20
MAX_TRIGGER_RADIUS_M = 500


class AdminStopInput(_In):
    place_id: uuid.UUID
    title: str = Field(min_length=1, max_length=200)
    transcript: str | None = Field(default=None, max_length=20_000)
    audio_media_id: uuid.UUID | None = None
    trigger_radius_m: int = Field(default=50, ge=MIN_TRIGGER_RADIUS_M, le=MAX_TRIGGER_RADIUS_M)


class AdminAudioTourStopsRequest(_In):
    stops: list[AdminStopInput] = Field(max_length=50)


# ─────────────────────────────── walking routes (GUIDE-003) ───────────────────────────────


class RoutePoint(BaseModel):
    """A catalog place (``place_id``) or, for the start only, the traveller's position."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    place_id: uuid.UUID | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def _one_form(self) -> Self:
        coordinates = self.lat is not None or self.lng is not None
        if self.place_id is not None and coordinates:
            raise ValueError("a point is a place_id or lat/lng, not both")
        if self.place_id is None and (self.lat is None or self.lng is None):
            raise ValueError("a point needs a place_id, or both lat and lng")
        return self


class WalkingRouteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, populate_by_name=True)

    from_: RoutePoint = Field(alias="from")
    to: RoutePoint
    # A trip day's stops between the two, in order (at most 25 points in all).
    via: list[RoutePoint] = Field(default_factory=list, max_length=23)

    @model_validator(mode="after")
    def _places_after_start(self) -> Self:
        # Only the start may be a raw position (the traveller's): the rest are public places.
        if any(p.place_id is None for p in (self.to, *self.via)):
            raise ValueError("to and via must be places (place_id)")
        return self


class LineString(_Out):
    type: Literal["LineString"]
    coordinates: list[tuple[float, float]]  # [lng, lat] pairs (GeoJSON order)


class WalkingRoute(_Out):
    geometry: LineString
    distance_m: int
    duration_s: int
    profile: Literal["foot-walking"]
    provider: str
    attribution: str
