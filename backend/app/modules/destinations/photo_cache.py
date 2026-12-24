"""The cache of Commons photos for places and destinations (DEST-003, DEST-007, ADR-0038).

An item's photos are read from Wikimedia Commons on first view and kept for a month; while Commons
can't be reached the cache is served as it is and the read is tried again an hour later. Images
are passed through for clients whose image loader Wikimedia refuses.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError, ErrorCode
from app.core.time import Clock
from app.modules.destinations.models import CommonsPhoto
from app.modules.destinations.place_photos import (
    FetchedPhoto,
    PhotoSource,
    PhotoSourceError,
    credit_name,
)
from app.modules.destinations.schemas import PlacePhoto, PlacePhotoList
from app.modules.media.schemas import MediaAttribution

logger = logging.getLogger(__name__)

PHOTOS_FRESH_FOR = timedelta(days=30)
PHOTOS_RETRY_AFTER = timedelta(hours=1)


@dataclass(frozen=True, slots=True)
class PhotoOwner:
    """What has photos: its table (with ``photos_checked_at``), its photo table and the photo
    table's key column, which rows can be read, and the row's Wikidata item."""

    table: type[Any]
    photos: type[Any]  # a CommonsPhoto table
    key: str
    readable: Callable[[Any], bool]
    wikidata_id: Callable[[Any], str | None]
    category: bool  # also the files of the item's Commons category


def commons_attribution(row: CommonsPhoto) -> MediaAttribution:
    """The credit Commons' licences ask for: author, source and licence."""
    return MediaAttribution(
        text=f"{credit_name(row.author)} / Wikimedia Commons",
        license=row.license,
        url=row.page_url,
    )


class CommonsPhotoCache:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        source: PhotoSource | None,
        owner: PhotoOwner,
        not_found: Callable[[], AppError],
    ) -> None:
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._source = source
        self._owner = owner
        self._not_found = not_found

    async def photos(self, owner_id: uuid.UUID) -> PlacePhotoList:
        owner = self._owner
        async with self._sessionmaker() as session:
            row = await session.get(owner.table, owner_id)
            if row is None or not owner.readable(row):
                raise self._not_found()
            qid = owner.wikidata_id(row)
            if self._source is None or qid is None or self._fresh(row):
                return await self._list(session, owner_id)
        fetched: list[FetchedPhoto] | None
        try:
            fetched = await self._source.fetch(qid, category=owner.category)
        except PhotoSourceError as exc:
            logger.warning("photos unavailable for %s: %s", qid, exc)
            fetched = None
        async with self._sessionmaker() as session, session.begin():
            row = await session.get(owner.table, owner_id, with_for_update=True)
            if row is None:
                raise self._not_found()
            if not self._fresh(row):  # a parallel request may have refreshed them
                now = self._clock.now()
                if fetched is None:
                    row.photos_checked_at = now - PHOTOS_FRESH_FOR + PHOTOS_RETRY_AFTER
                else:
                    key = getattr(owner.photos, owner.key)
                    await session.execute(delete(owner.photos).where(key == owner_id))
                    session.add_all(
                        self._row(owner_id, position, photo)
                        for position, photo in enumerate(fetched)
                    )
                    row.photos_checked_at = now
            await session.flush()
            return await self._list(session, owner_id)

    async def image(self, owner_id: uuid.UUID, position: int, *, small: bool) -> tuple[bytes, str]:
        """One photo's image, fetched from Commons for clients whose image loader Wikimedia
        refuses (its robot policy wants clients to name themselves)."""
        if self._source is None:
            raise self._not_found()
        owner = self._owner
        async with self._sessionmaker() as session:
            row = await session.get(owner.table, owner_id)
            photo = await session.get(owner.photos, (owner_id, position))
            if row is None or not owner.readable(row) or photo is None:
                raise self._not_found()
            url = photo.thumb_url if small else photo.url
        try:
            return await self._source.download(url)
        except PhotoSourceError as exc:
            logger.warning("photo download failed: %s", exc)
            raise AppError(
                ErrorCode.UPSTREAM_UNAVAILABLE, "The photo can't be loaded right now."
            ) from exc

    def _fresh(self, row: Any) -> bool:
        checked = row.photos_checked_at
        return checked is not None and self._clock.now() - checked < PHOTOS_FRESH_FOR

    def _row(self, owner_id: uuid.UUID, position: int, photo: FetchedPhoto) -> CommonsPhoto:
        row: CommonsPhoto = self._owner.photos(
            **{self._owner.key: owner_id},
            position=position,
            file_title=photo.file_title,
            url=photo.url,
            thumb_url=photo.thumb_url,
            width=photo.width,
            height=photo.height,
            author=photo.author,
            license=photo.license,
            page_url=photo.page_url,
            description=photo.description,
        )
        return row

    async def _list(self, session: AsyncSession, owner_id: uuid.UUID) -> PlacePhotoList:
        photos = self._owner.photos
        rows: Sequence[CommonsPhoto] = (
            await session.scalars(
                select(photos)
                .where(getattr(photos, self._owner.key) == owner_id)
                .order_by(photos.position)
            )
        ).all()
        return PlacePhotoList(
            items=[
                PlacePhoto(
                    url=row.url,
                    thumb_url=row.thumb_url,
                    width=row.width,
                    height=row.height,
                    description=row.description,
                    attribution=commons_attribution(row),
                )
                for row in rows
            ]
        )
