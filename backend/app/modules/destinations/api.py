"""HTTP adapters for ``/v1/destinations*`` (anonymous-capable except ``resolve``)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

import anyio
from fastapi import APIRouter, Depends, Header, Path, Query, Request, Response

from app.core.errors import AppError, ErrorCode, FieldError
from app.core.http_cache import edge_cached
from app.core.i18n import parse_accept_language
from app.core.pagination import Page
from app.core.ratelimit import rate_limited
from app.core.security.authn import get_principal
from app.core.security.principal import Principal
from app.modules.destinations.models import PLACE_CATEGORIES, Continent, DestinationKind
from app.modules.destinations.photo_transcode import PhotoSize, compact_photo
from app.modules.destinations.schemas import (
    Destination,
    DestinationSummary,
    Place,
    PlaceOpeningHours,
    PlacePhotoList,
    PlaceSummary,
    Suggestion,
)
from app.modules.destinations.service import (
    DestinationService,
    ListFilters,
    PlaceService,
    city_level_only,
    ensure_fresh_fix,
)

# Search radius for a coarse device reading: roughly a whole city (LOC-008).
CITY_RADIUS_M = 20_000

router = APIRouter(prefix="/v1/destinations", tags=["destinations"])

_KINDS = {kind.value for kind in DestinationKind}
_CONTINENTS = {c.value for c in Continent}
CountryCode = Annotated[str | None, Query(pattern=r"^[A-Z]{2}$")]
Limit = Annotated[int, Query(ge=1, le=100)]
CursorParam = Annotated[str | None, Query(max_length=1024)]
AcceptLanguage = Annotated[str | None, Header(alias="Accept-Language", max_length=200)]


def _service(request: Request) -> DestinationService:
    service: DestinationService = request.app.state.destination_service
    return service


def _kinds(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    kinds = tuple(dict.fromkeys(k.strip() for k in raw.split(",") if k.strip()))
    unknown = [k for k in kinds if k not in _KINDS]
    if unknown:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "Unknown destination kind.",
            errors=[
                FieldError(
                    field="/kind", code="enum", message=f"Unknown kind: {', '.join(unknown)}"
                )
            ],
        )
    return kinds


def _preferences(accept_language: str | None) -> list[str]:
    return parse_accept_language(accept_language)


@router.get("", response_model=Page[DestinationSummary], dependencies=[Depends(edge_cached)])
async def list_destinations(
    request: Request,
    accept_language: AcceptLanguage = None,
    kind: Annotated[str | None, Query(max_length=120)] = None,
    country: CountryCode = None,
    continent: Annotated[str | None, Query(max_length=40)] = None,
    featured: bool | None = None,
    sort: Literal["popularity", "slug"] = "popularity",
    cursor: CursorParam = None,
    limit: Limit = 20,
) -> Page[DestinationSummary]:
    if continent is not None and continent not in _CONTINENTS:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "Unknown continent.",
            errors=[FieldError(field="/continent", code="enum", message="Unknown continent.")],
        )
    filters = ListFilters(
        kinds=_kinds(kind), country=country, continent=continent, featured=featured
    )
    return await _service(request).list(
        filters, sort=sort, cursor=cursor, limit=limit, preferences=_preferences(accept_language)
    )


@router.get(
    "/search", response_model=Page[DestinationSummary], openapi_extra=rate_limited("search")
)
async def search_destinations(
    request: Request,
    q: Annotated[str, Query(min_length=2, max_length=80)],
    accept_language: AcceptLanguage = None,
    kind: Annotated[str | None, Query(max_length=120)] = None,
    country: CountryCode = None,
    limit: Limit = 10,
) -> Page[DestinationSummary]:
    return await _service(request).search(
        q,
        kinds=_kinds(kind),
        country=country,
        limit=limit,
        preferences=_preferences(accept_language),
    )


@router.get("/suggest", response_model=Page[Suggestion], openapi_extra=rate_limited("search"))
async def suggest_destinations(
    request: Request,
    q: Annotated[str, Query(min_length=2, max_length=80)],
    accept_language: AcceptLanguage = None,
    limit: Annotated[int, Query(ge=1, le=20)] = 10,
) -> Page[Suggestion]:
    """Search as you type (ADR-0035): towns, neighbourhoods, countries and tourist places,
    never streets or addresses."""
    return await _service(request).suggest(
        q, limit=limit, preferences=_preferences(accept_language)
    )


@router.get(
    "/featured", response_model=Page[DestinationSummary], dependencies=[Depends(edge_cached)]
)
async def featured_destinations(
    request: Request,
    accept_language: AcceptLanguage = None,
    cursor: CursorParam = None,
    limit: Limit = 20,
) -> Page[DestinationSummary]:
    return await _service(request).featured(
        cursor=cursor, limit=limit, preferences=_preferences(accept_language)
    )


@router.get("/lookup", response_model=Destination, dependencies=[Depends(edge_cached)])
async def lookup_destination(
    request: Request,
    path: Annotated[
        str,
        Query(
            max_length=300,
            pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*){0,5}$",
        ),
    ],
    accept_language: AcceptLanguage = None,
) -> Destination:
    return await _service(request).lookup(path, preferences=_preferences(accept_language))


@router.get("/resolve", response_model=Destination)
async def resolve_destination(
    request: Request,
    _principal: Annotated[Principal, Depends(get_principal)],
    near: Annotated[str, Query(max_length=40)],
    accept_language: AcceptLanguage = None,
    near_ts: datetime | None = None,
    near_accuracy_m: Annotated[float | None, Query(ge=0, le=100_000)] = None,
) -> Destination:
    ensure_fresh_fix(near_ts, request.app.state.clock.now(), field="/near_ts")
    return await _service(request).resolve(
        near,
        preferences=_preferences(accept_language),
        city_level=city_level_only(near_accuracy_m),
    )


@router.get("/{destination_id}", response_model=Destination, dependencies=[Depends(edge_cached)])
async def get_destination(
    destination_id: uuid.UUID, request: Request, accept_language: AcceptLanguage = None
) -> Destination:
    return await _service(request).get(destination_id, preferences=_preferences(accept_language))


@router.get(
    "/{destination_id}/children",
    response_model=Page[DestinationSummary],
    dependencies=[Depends(edge_cached)],
)
async def destination_children(
    destination_id: uuid.UUID,
    request: Request,
    accept_language: AcceptLanguage = None,
    cursor: CursorParam = None,
    limit: Limit = 20,
) -> Page[DestinationSummary]:
    return await _service(request).children(
        destination_id, cursor=cursor, limit=limit, preferences=_preferences(accept_language)
    )


@router.get(
    "/{destination_id}/photos", response_model=PlacePhotoList, dependencies=[Depends(edge_cached)]
)
async def get_destination_photos(destination_id: uuid.UUID, request: Request) -> PlacePhotoList:
    return await _service(request).photos(destination_id)


@router.get(
    "/{destination_id}/photos/{position}",
    response_class=Response,
    responses={200: {"content": {"image/jpeg": {}, "image/webp": {}, "image/png": {}}}},
)
async def get_destination_photo_image(
    destination_id: uuid.UUID,
    position: Annotated[int, Path(ge=0, le=49)],
    request: Request,
    size: PhotoSize = "large",
) -> Response:
    body, media_type = await _service(request).photo_image(
        destination_id, position, small=size == "small"
    )
    return await _photo_response(body, media_type, size)


# A day, on the device and at the edge: the photo at a position can change when the list is read
# again from Commons. A stale copy may be served for another day while the edge refreshes it.
PHOTO_CACHE_CONTROL = "public, max-age=86400, s-maxage=86400, stale-while-revalidate=86400"


async def _photo_response(body: bytes, media_type: str, size: PhotoSize) -> Response:
    # Re-encoding is CPU work: off the event loop.
    body, media_type = await anyio.to_thread.run_sync(compact_photo, body, media_type, size)
    return Response(body, media_type=media_type, headers={"Cache-Control": PHOTO_CACHE_CONTROL})


# ─────────────────────────────── places (BL-4.01) ───────────────────────────────

places_router = APIRouter(prefix="/v1/places", tags=["places"])
_PLACE_CATEGORIES = set(PLACE_CATEGORIES)


def _places(request: Request) -> PlaceService:
    service: PlaceService = request.app.state.place_service
    return service


def _categories(raw: str | None) -> tuple[str, ...]:
    if not raw:
        return ()
    categories = tuple(dict.fromkeys(c.strip() for c in raw.split(",") if c.strip()))
    unknown = [c for c in categories if c not in _PLACE_CATEGORIES]
    if unknown:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "Unknown place category.",
            errors=[
                FieldError(
                    field="/category",
                    code="enum",
                    message=f"Unknown category: {', '.join(unknown)}",
                )
            ],
        )
    return categories


@places_router.get("/nearby", response_model=Page[PlaceSummary])
async def nearby_places(
    request: Request,
    principal: Annotated[Principal, Depends(get_principal)],
    near: Annotated[str, Query(max_length=64)],
    accept_language: AcceptLanguage = None,
    radius_m: Annotated[int, Query(ge=50, le=20000)] = 1500,
    category: Annotated[str | None, Query(max_length=300)] = None,
    cursor: CursorParam = None,
    limit: Limit = 20,
    near_ts: datetime | None = None,
    near_accuracy_m: Annotated[float | None, Query(ge=0, le=100_000)] = None,
) -> Page[PlaceSummary]:
    ensure_fresh_fix(near_ts, request.app.state.clock.now(), field="/near_ts")
    return await _places(request).nearby(
        near,
        # A coarse reading can't tell which part of the city the device is in (LOC-008).
        radius_m=CITY_RADIUS_M if city_level_only(near_accuracy_m) else radius_m,
        categories=_categories(category),
        cursor=cursor,
        limit=limit,
        preferences=_preferences(accept_language),
    )


@places_router.get(
    "/search", response_model=Page[PlaceSummary], openapi_extra=rate_limited("search")
)
async def search_places(
    request: Request,
    principal: Annotated[Principal, Depends(get_principal)],
    q: Annotated[str, Query(min_length=2, max_length=80)],
    destination_id: uuid.UUID,
    accept_language: AcceptLanguage = None,
    category: Annotated[str | None, Query(max_length=300)] = None,
    limit: Limit = 20,
) -> Page[PlaceSummary]:
    return await _places(request).search(
        q,
        destination_id=destination_id,
        categories=_categories(category),
        limit=limit,
        preferences=_preferences(accept_language),
    )


@places_router.get(
    "/{place_id}/photos", response_model=PlacePhotoList, dependencies=[Depends(edge_cached)]
)
async def get_place_photos(place_id: uuid.UUID, request: Request) -> PlacePhotoList:
    return await _places(request).photos(place_id)


@places_router.get(
    "/{place_id}/opening-hours",
    response_model=PlaceOpeningHours,
    dependencies=[Depends(edge_cached)],
)
async def get_place_opening_hours(place_id: uuid.UUID, request: Request) -> PlaceOpeningHours:
    return await _places(request).opening_hours(place_id)


@places_router.get(
    "/{place_id}/photos/{position}",
    response_class=Response,
    responses={200: {"content": {"image/jpeg": {}, "image/webp": {}, "image/png": {}}}},
)
async def get_place_photo_image(
    place_id: uuid.UUID,
    position: Annotated[int, Path(ge=0, le=49)],
    request: Request,
    size: PhotoSize = "large",
) -> Response:
    body, media_type = await _places(request).photo_image(place_id, position, small=size == "small")
    return await _photo_response(body, media_type, size)


@places_router.get("/{place_id}", response_model=Place, dependencies=[Depends(edge_cached)])
async def get_place(
    place_id: uuid.UUID, request: Request, accept_language: AcceptLanguage = None
) -> Place:
    return await _places(request).get(place_id, preferences=_preferences(accept_language))
