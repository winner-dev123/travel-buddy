"""Walking route previews (GUIDE-003, SCR-047, ADR-0041).

``POST /v1/routes/walking`` draws the walking route from a start to a place, or along a trip day's
stops, through a ``RoutingProvider``. The adapter is OpenRouteService's ``foot-walking`` profile,
called with the operator's key (``ORS_API_KEY``), which never reaches a device. Without a key the
endpoint answers ``503 routing_unavailable`` and ``GET /v1/client-config`` says
``walking_routes: false``, so the apps hide the button.

Privacy: every point but the start is a catalog place (sent by id, resolved here to its public
coordinates). The start may be the traveller's current position; it goes to the provider for that
one request and is never stored or logged. Only routes made of places alone are cached, in memory,
for ten minutes. Previews only, no turn-by-turn navigation: "Open in Maps" hands that to the
phone's own maps app.
"""

from __future__ import annotations

import logging
import math
from collections import OrderedDict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from itertools import pairwise
from typing import Final, Protocol

import httpx
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError, ErrorCode
from app.core.time import Clock
from app.modules.destinations import service as destinations
from app.modules.guides.schemas import (
    LineString,
    RoutePoint,
    WalkingRoute,
    WalkingRouteRequest,
)

logger = logging.getLogger(__name__)

# A walking preview, not a hike planner: farther than this as the crow flies, nobody walks it.
MAX_STRAIGHT_KM: Final = 40.0
CACHE_TTL: Final = timedelta(minutes=10)
CACHE_SIZE: Final = 512
ORS_ATTRIBUTION: Final = "© openrouteservice.org by HeiGIT · © OpenStreetMap contributors"


@dataclass(frozen=True, slots=True)
class Route:
    """A route line as (lng, lat) pairs, its length in metres and walking time in seconds."""

    coordinates: list[tuple[float, float]]
    distance_m: float
    duration_s: float


class RoutingError(Exception):
    """The provider couldn't answer (down, slow, over its limits, refused the key)."""


class NoRouteError(Exception):
    """The provider answered: there is no walking route between these points."""


class RoutingProvider(Protocol):
    name: str
    attribution: str

    async def walking(self, points: Sequence[tuple[float, float]]) -> Route:
        """A walking route through ``points`` (lat, lng), in order."""
        ...


class OpenRouteService:
    """OpenRouteService directions, ``foot-walking`` profile, GeoJSON answer."""

    name = "openrouteservice"
    attribution = ORS_ATTRIBUTION

    def __init__(self, client: httpx.AsyncClient, *, api_key: str, base_url: str) -> None:
        self._client = client
        self._key = api_key
        self._url = f"{base_url.rstrip('/')}/v2/directions/foot-walking/geojson"

    async def walking(self, points: Sequence[tuple[float, float]]) -> Route:
        body = {
            "coordinates": [[round(lng, 6), round(lat, 6)] for lat, lng in points],
            "instructions": False,
            "elevation": False,
            "units": "m",
        }
        try:
            response = await self._client.post(
                self._url,
                json=body,
                headers={
                    "Authorization": self._key,
                    "Accept": "application/geo+json, application/json",
                },
                timeout=httpx.Timeout(15.0, connect=5.0),
            )
        except httpx.HTTPError as exc:
            # Never log the request: it may carry the traveller's position.
            logger.warning("openrouteservice unreachable: %s", type(exc).__name__)
            raise RoutingError from exc
        if response.status_code in (400, 404):
            code = _error_code(response)
            if code in (2004, 2009, 2010):  # too long, no route, a point off the network
                raise NoRouteError
            logger.warning("openrouteservice refused a route: code %s", code)
            raise RoutingError
        if response.status_code != httpx.codes.OK:
            logger.warning("openrouteservice answered %s", response.status_code)
            raise RoutingError
        try:
            feature = response.json()["features"][0]
            coordinates = [(float(c[0]), float(c[1])) for c in feature["geometry"]["coordinates"]]
            summary = feature["properties"].get("summary", {})
            route = Route(
                coordinates=coordinates,
                distance_m=float(summary.get("distance", 0.0)),
                duration_s=float(summary.get("duration", 0.0)),
            )
        except (ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
            logger.warning("openrouteservice answered an unexpected shape")
            raise RoutingError from exc
        if len(route.coordinates) < 2:
            raise NoRouteError
        return route


def _error_code(response: httpx.Response) -> int | None:
    try:
        error = response.json().get("error")
        code = error.get("code") if isinstance(error, dict) else None
        return int(code) if code is not None else None
    except (ValueError, AttributeError, TypeError):
        return None


def _km(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Great-circle distance between (lat, lng) points."""
    lat1, lng1, lat2, lng2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    )
    return 2 * 6371.0 * math.asin(min(1.0, math.sqrt(h)))


def _rounded(value: float, places: int = 6) -> float:
    return round(value, places)


class RoutingService:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        provider: RoutingProvider | None,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._provider = provider
        self._cache: OrderedDict[tuple[str, ...], tuple[datetime, WalkingRoute]] = OrderedDict()

    @property
    def available(self) -> bool:
        return self._provider is not None

    async def _coordinates(self, points: Sequence[RoutePoint]) -> list[tuple[float, float]]:
        ids = [p.place_id for p in points if p.place_id is not None]
        async with self._sessionmaker() as session:
            places = await destinations.place_summaries(session, ids, ["en"])
        resolved: list[tuple[float, float]] = []
        for point in points:
            if point.place_id is None:
                assert point.lat is not None  # validated: lat and lng together
                assert point.lng is not None
                resolved.append((point.lat, point.lng))
                continue
            place = places.get(point.place_id)
            if place is None:
                raise AppError(ErrorCode.NOT_FOUND, "Place not found.")
            resolved.append((place.location.lat, place.location.lng))
        return resolved

    def _cached(self, key: tuple[str, ...] | None, now: datetime) -> WalkingRoute | None:
        if key is None or key not in self._cache:
            return None
        at, route = self._cache[key]
        if now - at > CACHE_TTL:
            del self._cache[key]
            return None
        self._cache.move_to_end(key)
        return route

    def _remember(self, key: tuple[str, ...] | None, now: datetime, route: WalkingRoute) -> None:
        if key is None:
            return
        self._cache[key] = (now, route)
        self._cache.move_to_end(key)
        while len(self._cache) > CACHE_SIZE:
            self._cache.popitem(last=False)

    async def walking(self, request: WalkingRouteRequest) -> WalkingRoute:
        provider = self._provider
        if provider is None:
            raise AppError(ErrorCode.ROUTING_UNAVAILABLE, "Walking routes aren't available.")
        points = [request.from_, *request.via, request.to]
        # Routes of places alone are the same for everyone: cached by place ids. A route from the
        # traveller's position is never kept.
        key = (
            tuple(str(p.place_id) for p in points)
            if all(p.place_id is not None for p in points)
            else None
        )
        now = self._clock.now()
        cached = self._cached(key, now)
        if cached is not None:
            return cached
        coordinates = await self._coordinates(points)
        straight = sum(_km(a, b) for a, b in pairwise(coordinates))
        if straight > MAX_STRAIGHT_KM:
            raise AppError(ErrorCode.ROUTE_NOT_FOUND, "These places are too far apart to walk.")
        try:
            route = await provider.walking(coordinates)
        except NoRouteError as exc:
            raise AppError(ErrorCode.ROUTE_NOT_FOUND, "There's no walking route here.") from exc
        except RoutingError as exc:
            raise AppError(
                ErrorCode.ROUTING_UNAVAILABLE, "Walking routes can't be drawn right now."
            ) from exc
        result = WalkingRoute(
            geometry=LineString(
                type="LineString",
                coordinates=[(_rounded(lng), _rounded(lat)) for lng, lat in route.coordinates],
            ),
            distance_m=round(route.distance_m),
            duration_s=round(route.duration_s),
            profile="foot-walking",
            provider=provider.name,
            attribution=provider.attribution,
        )
        self._remember(key, now, result)
        return result


def build_routing_provider(
    client: httpx.AsyncClient, *, api_key: str | None, base_url: str
) -> RoutingProvider | None:
    """OpenRouteService when a key is configured; none otherwise (routes answer 503)."""
    if not api_key:
        return None
    return OpenRouteService(client, api_key=api_key, base_url=base_url)
