"""The cache of places' OpenStreetMap opening hours (DEST-003).

A place's hours are read from OpenStreetMap on first view and kept for two weeks, including the
answer "OSM has none". While OSM can't be reached the cache is served as it is (or nothing, the
first time), and the next view tries again.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Final

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError
from app.core.time import Clock
from app.modules.destinations.models import Destination as DestinationRow
from app.modules.destinations.models import Place as PlaceRow
from app.modules.destinations.models import PlaceOpeningHours as HoursRow
from app.modules.destinations.opening_hours import (
    DAYS,
    FetchedHours,
    HoursSource,
    HoursSourceError,
    parse_week,
)
from app.modules.destinations.place_photos import wikidata_id
from app.modules.destinations.place_sources import (
    OSM_ATTRIBUTION,
    OSM_COPYRIGHT_URL,
    OSM_LICENSE,
    OSM_PROVIDER,
)
from app.modules.destinations.schemas import (
    OpeningDay,
    OpeningInterval,
    PlaceAttribution,
    PlaceOpeningHours,
)

logger = logging.getLogger(__name__)

HOURS_FRESH_FOR: Final = timedelta(days=14)
_OSM_CREDIT: Final = PlaceAttribution(
    provider=OSM_PROVIDER, license=OSM_LICENSE, text=OSM_ATTRIBUTION, url=OSM_COPYRIGHT_URL
)


def opening_hours_view(
    *,
    text: str | None,
    website: str | None,
    phone: str | None,
    time_zone: str,
    checked_at: datetime | None,
) -> PlaceOpeningHours:
    parsed = parse_week(text)
    found = bool(text or website or phone)
    return PlaceOpeningHours(
        opening_hours=text,
        week=None
        if parsed is None
        else [
            OpeningDay(
                day=day.lower(),  # type: ignore[arg-type]
                intervals=[OpeningInterval(opens=o, closes=c) for o, c in parsed.week[index]],
            )
            for index, day in enumerate(DAYS)
        ],
        holidays_vary=bool(parsed and parsed.holidays_vary) or bool(text and "PH" in text),
        time_zone=time_zone,
        website=website,
        phone=phone,
        checked_at=checked_at,
        attribution=_OSM_CREDIT if found else None,
    )


class OpeningHoursCache:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        source: HoursSource | None,
        readable: Callable[[PlaceRow], bool],
        not_found: Callable[[], AppError],
    ) -> None:
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._source = source
        self._readable = readable
        self._not_found = not_found

    async def get(self, place_id: uuid.UUID) -> PlaceOpeningHours:
        async with self._sessionmaker() as session:
            place = await session.get(PlaceRow, place_id)
            if place is None or not self._readable(place):
                raise self._not_found()
            time_zone = await session.scalar(
                select(DestinationRow.time_zone).where(DestinationRow.id == place.destination_id)
            )
            cached = await session.get(HoursRow, place_id)
            qid = wikidata_id(place.provider, place.provider_place_id, place.attributes)
            lat, lng = place.lat, place.lng
            if place.provider == OSM_PROVIDER:
                # Places read from OSM itself carry their published hours.
                attributes = place.attributes
                return opening_hours_view(
                    text=_str(attributes.get("opening_hours")),
                    website=_str(attributes.get("website")),
                    phone=_str(attributes.get("phone")),
                    time_zone=time_zone or "UTC",
                    checked_at=place.data_freshness_at,
                )
        now = self._clock.now()
        fresh = cached is not None and now - cached.checked_at < HOURS_FRESH_FOR
        if not fresh and self._source is not None and qid is not None:
            read, fetched = await self._fetch(qid, lat, lng)
            if read:
                cached = await self._store(place_id, fetched, now)
        if cached is None:
            return opening_hours_view(
                text=None, website=None, phone=None, time_zone=time_zone or "UTC", checked_at=None
            )
        return opening_hours_view(
            text=cached.opening_hours,
            website=cached.website,
            phone=cached.phone,
            time_zone=time_zone or "UTC",
            checked_at=cached.checked_at,
        )

    async def _fetch(self, qid: str, lat: float, lng: float) -> tuple[bool, FetchedHours | None]:
        """Whether OSM was read, and the element it has (``None``: none)."""
        assert self._source is not None
        try:
            return True, await self._source.fetch(wikidata_id=qid, lat=lat, lng=lng)
        except HoursSourceError as exc:
            logger.warning("opening hours not read: %s", exc)
            return False, None

    async def _store(
        self, place_id: uuid.UUID, fetched: FetchedHours | None, now: datetime
    ) -> HoursRow:
        values = {
            "opening_hours": fetched.opening_hours if fetched else None,
            "website": fetched.website if fetched else None,
            "phone": fetched.phone if fetched else None,
            "osm_element": fetched.element if fetched else None,
            "checked_at": now,
        }
        async with self._sessionmaker() as session:
            await session.execute(
                insert(HoursRow)
                .values(place_id=place_id, **values)
                .on_conflict_do_update(index_elements=[HoursRow.place_id], set_=values)
            )
            await session.commit()
        return HoursRow(place_id=place_id, **values)


def _str(value: object) -> str | None:
    return value if isinstance(value, str) and value.strip() else None
