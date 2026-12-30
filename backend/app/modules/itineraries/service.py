"""Travel itinerary: a Premium record of trips taken and the places visited (ADR-0043).

- An itinerary belongs to its owner, who alone changes it. Its visits are kept in order; each
  has a point (a catalog place's, a destination's centre or a pin dropped by the traveller and
  rounded to about 110 m), the days spent there, notes, up to 10 private photos and the people
  who were there (connections on the app, or names typed in).
- Premium only: without Premium the owner's itineraries are kept but locked (every route answers
  ``403 entitlement_required`` with ``entitlement = itinerary``) and come back unchanged when
  Premium does. Nothing is deleted because Premium ended.
- Privacy per itinerary: ``private`` (the owner), ``companions`` (also the connections tagged on
  any of its visits, read only) or ``connections`` (also the owner's connections). Viewers need
  no Premium, but read only while the owner has it; blocked people and strangers get 404.
- Account deletion erases it with the account (``users`` cascade, media erasure saga); the
  personal-data export includes it.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import date

from sqlalchemy import Date, Uuid, cast, delete, func, literal, or_, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.elements import ColumnElement

from app.core.errors import AppError, ErrorCode, FieldError
from app.core.pagination import CursorCodec, PageInfo
from app.core.security.principal import Principal
from app.core.time import Clock
from app.modules.billing import service as billing
from app.modules.connections import service as connections
from app.modules.destinations import service as destinations
from app.modules.destinations.schemas import DestinationSummary, PlaceSummary
from app.modules.itineraries.models import (
    TravelItinerary,
    TravelItineraryCompanion,
    TravelItineraryPhoto,
    TravelItineraryVisit,
)
from app.modules.itineraries.schemas import (
    MAX_COMPANIONS,
    MAX_PHOTOS,
    CompanionInput,
    CreateItineraryRequest,
    FromTripRequest,
    ItineraryCompanionOut,
    ItineraryOut,
    ItineraryStop,
    ItinerarySummary,
    ItinerarySummaryPage,
    ItineraryVisitOut,
    ReorderVisitsRequest,
    UpdateItineraryRequest,
    VisitInput,
    VisitPatch,
    VisitPoint,
)
from app.modules.media import service as media
from app.modules.media.schemas import MediaRef
from app.modules.platform import service as platform
from app.modules.profiles import service as profiles
from app.modules.trips import service as trips
from app.modules.trust_safety import service as trust_safety

CREATE_ROUTE = "POST /v1/itineraries"
FROM_TRIP_ROUTE = "POST /v1/itineraries/from-trip"
MEDIA_PURPOSE = "itinerary"
MAX_VISITS = 100
MAX_ITINERARIES = 500
# Dropped pins and "I'm here" points keep 3 decimals (~110 m), like every device position (LOC-003).
POINT_DECIMALS = 3


def _not_found() -> AppError:
    return AppError(ErrorCode.NOT_FOUND, "Itinerary not found.")


def _invalid(field: str, message: str) -> AppError:
    return AppError(
        ErrorCode.VALIDATION_FAILED,
        message,
        errors=[FieldError(field=field, code="invalid", message=message)],
    )


def _locked() -> AppError:
    return AppError(
        ErrorCode.ENTITLEMENT_REQUIRED,
        "Your travel itinerary is part of Premium. It is kept safe and comes back with Premium.",
        extensions={"entitlement": billing.Feature.ITINERARY.value},
    )


def _check_version(current: int, if_match: str | None) -> None:
    if if_match is None:
        raise AppError(ErrorCode.PRECONDITION_REQUIRED, "Send If-Match with the itinerary version.")
    if if_match.strip().strip('"') != str(current):
        raise AppError(
            ErrorCode.PRECONDITION_FAILED, "This itinerary changed elsewhere. Reload and try again."
        )


def _nights(arrived: date | None, left: date | None) -> int | None:
    if arrived is None or left is None:
        return None
    return (left - arrived).days


def _rounded(point: VisitPoint) -> tuple[float, float]:
    return round(point.lat, POINT_DECIMALS), round(point.lng, POINT_DECIMALS)


class ItineraryService:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        cursors: CursorCodec,
        clock: Clock,
        sign: media.Signer | None = None,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._cursors = cursors
        self._clock = clock
        self._sign = sign

    # ─────────────────────────────── access ───────────────────────────────

    async def _premium(self, session: AsyncSession, user_id: uuid.UUID) -> bool:
        return await billing.has(session, user_id, billing.Feature.ITINERARY, at=self._clock.now())

    async def _require_premium(self, session: AsyncSession, user_id: uuid.UUID) -> None:
        if not await self._premium(session, user_id):
            raise _locked()

    async def _owned(
        self, session: AsyncSession, itinerary_id: uuid.UUID, user_id: uuid.UUID
    ) -> TravelItinerary:
        """The caller's own itinerary, locked for the change, while they have Premium."""
        itinerary = await session.get(TravelItinerary, itinerary_id, with_for_update=True)
        if itinerary is None or itinerary.deleted_at is not None:
            raise _not_found()
        if itinerary.owner_id != user_id:
            if await self._may_view(session, itinerary, user_id):
                raise AppError(ErrorCode.FORBIDDEN, "You can view this itinerary but not edit it.")
            raise _not_found()
        await self._require_premium(session, user_id)
        return itinerary

    async def _may_view(
        self, session: AsyncSession, itinerary: TravelItinerary, user_id: uuid.UUID
    ) -> bool:
        """For someone other than the owner: shared with them, not blocked, owner has Premium."""
        if itinerary.privacy == "private" or await trust_safety.is_blocked(
            session, itinerary.owner_id, user_id
        ):
            return False
        tagged = await session.scalar(
            select(TravelItineraryCompanion.id)
            .join(
                TravelItineraryVisit, TravelItineraryVisit.id == TravelItineraryCompanion.visit_id
            )
            .where(
                TravelItineraryVisit.itinerary_id == itinerary.id,
                TravelItineraryCompanion.user_id == user_id,
            )
            .limit(1)
        )
        shared = tagged is not None or (
            itinerary.privacy == "connections"
            and user_id in await connections.connected_ids(session, itinerary.owner_id, [user_id])
        )
        return shared and await self._premium(session, itinerary.owner_id)

    async def _readable(
        self, session: AsyncSession, itinerary_id: uuid.UUID, user_id: uuid.UUID
    ) -> TravelItinerary:
        itinerary = await session.get(TravelItinerary, itinerary_id)
        if itinerary is None or itinerary.deleted_at is not None:
            raise _not_found()
        if itinerary.owner_id == user_id:
            await self._require_premium(session, user_id)
            return itinerary
        if not await self._may_view(session, itinerary, user_id):
            raise _not_found()
        return itinerary

    def _touch(self, itinerary: TravelItinerary) -> None:
        itinerary.version += 1
        itinerary.updated_at = self._clock.now()

    # ─────────────────────────────── output ───────────────────────────────

    async def _visits(
        self, session: AsyncSession, itinerary_ids: Sequence[uuid.UUID]
    ) -> list[TravelItineraryVisit]:
        if not itinerary_ids:
            return []
        return list(
            await session.scalars(
                select(TravelItineraryVisit)
                .where(TravelItineraryVisit.itinerary_id.in_(list(itinerary_ids)))
                .order_by(TravelItineraryVisit.itinerary_id, TravelItineraryVisit.sort_order)
            )
        )

    async def _names(
        self,
        session: AsyncSession,
        visits: Sequence[TravelItineraryVisit],
        preferences: Sequence[str],
    ) -> tuple[dict[uuid.UUID, PlaceSummary], dict[uuid.UUID, DestinationSummary]]:
        places = await destinations.place_summaries(
            session, list({v.place_id for v in visits if v.place_id}), preferences
        )
        areas = await destinations.summaries_by_id(
            session, list({v.destination_id for v in visits if v.destination_id}), preferences
        )
        return places, areas

    @staticmethod
    def _name(
        visit: TravelItineraryVisit,
        places: dict[uuid.UUID, PlaceSummary],
        areas: dict[uuid.UUID, DestinationSummary],
    ) -> str | None:
        """What the traveller called it, else the place's or the destination's name."""
        if visit.label:
            return visit.label
        place = places.get(visit.place_id) if visit.place_id else None
        if place is not None:
            return place.name
        area = areas.get(visit.destination_id) if visit.destination_id else None
        return area.name if area is not None else None

    async def _out(
        self,
        session: AsyncSession,
        itinerary: TravelItinerary,
        viewer_id: uuid.UUID,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        visits = await self._visits(session, [itinerary.id])
        visit_ids = [v.id for v in visits]
        photos = (
            list(
                await session.scalars(
                    select(TravelItineraryPhoto)
                    .where(TravelItineraryPhoto.visit_id.in_(visit_ids))
                    .order_by(TravelItineraryPhoto.position)
                )
            )
            if visit_ids
            else []
        )
        companions = (
            list(
                await session.scalars(
                    select(TravelItineraryCompanion)
                    .where(TravelItineraryCompanion.visit_id.in_(visit_ids))
                    .order_by(TravelItineraryCompanion.position)
                )
            )
            if visit_ids
            else []
        )
        refs = await media.refs(session, [p.media_id for p in photos], sign=self._sign)
        users = await profiles.authors(
            session,
            list({itinerary.owner_id} | {c.user_id for c in companions if c.user_id}),
        )
        places, areas = await self._names(session, visits, preferences)
        photos_by: dict[uuid.UUID, list[MediaRef]] = {v: [] for v in visit_ids}
        for photo in photos:
            ref = refs.get(photo.media_id)
            if ref is not None:
                photos_by[photo.visit_id].append(ref)
        people_by: dict[uuid.UUID, list[ItineraryCompanionOut]] = {v: [] for v in visit_ids}
        for companion in companions:
            if companion.user_id is not None:
                person = users.get(companion.user_id)
                if person is None:
                    continue
                people_by[companion.visit_id].append(
                    ItineraryCompanionOut(user=profiles.user_summary(person), name=None)
                )
            else:
                people_by[companion.visit_id].append(
                    ItineraryCompanionOut(user=None, name=companion.name)
                )
        owner = users.get(itinerary.owner_id)
        assert owner is not None
        return ItineraryOut(
            id=itinerary.id,
            owner=profiles.user_summary(owner),
            role="owner" if itinerary.owner_id == viewer_id else "viewer",
            title=itinerary.title,
            start_date=itinerary.start_date,
            end_date=itinerary.end_date,
            privacy=itinerary.privacy,  # type: ignore[arg-type]
            source_trip_id=itinerary.source_trip_id,
            visits=[
                ItineraryVisitOut(
                    id=v.id,
                    position=index,
                    name=self._name(v, places, areas),
                    label=v.label,
                    location=VisitPoint(lat=v.lat, lng=v.lng),
                    place=places.get(v.place_id) if v.place_id else None,
                    destination=areas.get(v.destination_id) if v.destination_id else None,
                    arrived_on=v.arrived_on,
                    left_on=v.left_on,
                    nights=_nights(v.arrived_on, v.left_on),
                    notes=v.notes,
                    photos=photos_by[v.id],
                    companions=people_by[v.id],
                    updated_at=v.updated_at,
                )
                for index, v in enumerate(visits)
            ],
            version=itinerary.version,
            created_at=itinerary.created_at,
            updated_at=itinerary.updated_at,
        )

    async def _summaries(
        self,
        session: AsyncSession,
        rows: Sequence[TravelItinerary],
        viewer_id: uuid.UUID,
        preferences: Sequence[str],
    ) -> list[ItinerarySummary]:
        visits = await self._visits(session, [r.id for r in rows])
        places, areas = await self._names(session, visits, preferences)
        first_photo: dict[uuid.UUID, uuid.UUID] = {}
        if visits:
            photo_rows = (
                await session.execute(
                    select(TravelItineraryPhoto.visit_id, TravelItineraryPhoto.media_id)
                    .where(TravelItineraryPhoto.visit_id.in_([v.id for v in visits]))
                    .order_by(TravelItineraryPhoto.position)
                )
            ).all()
            for visit_id, media_id in photo_rows:
                first_photo.setdefault(visit_id, media_id)
        by_itinerary: dict[uuid.UUID, list[TravelItineraryVisit]] = {r.id: [] for r in rows}
        for visit in visits:
            by_itinerary[visit.itinerary_id].append(visit)
        covers: dict[uuid.UUID, uuid.UUID] = {}
        for row in rows:
            for visit in by_itinerary[row.id]:
                if visit.id in first_photo:
                    covers[row.id] = first_photo[visit.id]
                    break
        refs = await media.refs(session, list(covers.values()), sign=self._sign)
        owners = await profiles.authors(session, list({r.owner_id for r in rows}))
        out = []
        for row in rows:
            owner = owners.get(row.owner_id)
            if owner is None:
                continue
            out.append(
                ItinerarySummary(
                    id=row.id,
                    owner=profiles.user_summary(owner),
                    role="owner" if row.owner_id == viewer_id else "viewer",
                    title=row.title,
                    start_date=row.start_date,
                    end_date=row.end_date,
                    privacy=row.privacy,  # type: ignore[arg-type]
                    stops=[
                        ItineraryStop(
                            id=v.id,
                            position=index,
                            name=self._name(v, places, areas),
                            location=VisitPoint(lat=v.lat, lng=v.lng),
                        )
                        for index, v in enumerate(by_itinerary[row.id])
                    ],
                    cover=refs.get(covers[row.id]) if row.id in covers else None,
                    updated_at=row.updated_at,
                )
            )
        return out

    # ─────────────────────────────── where ───────────────────────────────

    async def _resolve_where(
        self,
        session: AsyncSession,
        *,
        place_id: uuid.UUID | None,
        destination_id: uuid.UUID | None,
        location: VisitPoint | None,
    ) -> tuple[uuid.UUID | None, uuid.UUID | None, float, float]:
        """(place, destination, lat, lng) for a visit: a sent point wins (rounded), else the
        place's, else the destination's centre."""
        point: tuple[float, float] | None = _rounded(location) if location is not None else None
        if place_id is not None:
            if not await destinations.place_is_listed(session, place_id):
                raise _invalid("/place_id", "Pick a place from the catalog.")
            if point is None:
                found = await destinations.place_summaries(session, [place_id], ["en"])
                summary = found.get(place_id)
                if summary is None:
                    raise _invalid("/place_id", "Pick a place from the catalog.")
                point = (summary.location.lat, summary.location.lng)
        if destination_id is not None:
            if not await destinations.is_active(session, destination_id):
                raise _invalid("/destination_id", "Pick a destination from the list.")
            if point is None:
                centre = (await destinations.centroids(session, [destination_id])).get(
                    destination_id
                )
                if centre is None:
                    raise _invalid("/destination_id", "Pick a destination from the list.")
                point = centre
        if point is None:
            raise _invalid("/location", "Say where this visit was.")
        return place_id, destination_id, point[0], point[1]

    async def _renumber(self, session: AsyncSession, itinerary_id: uuid.UUID) -> None:
        visits = await self._visits(session, [itinerary_id])
        for index, visit in enumerate(visits):
            visit.sort_order = index

    # ─────────────────────────────── itineraries ───────────────────────────────

    async def list_mine(
        self,
        user_id: uuid.UUID,
        *,
        cursor: str | None,
        limit: int,
        preferences: Sequence[str] = ("en",),
    ) -> ItinerarySummaryPage:
        """Newest trip first: by its first day (or when it was recorded), then newest record."""
        scope = f"itineraries.{user_id}"
        sort_day = func.coalesce(TravelItinerary.start_date, cast(TravelItinerary.created_at, Date))
        conditions: list[ColumnElement[bool]] = [
            TravelItinerary.owner_id == user_id,
            TravelItinerary.deleted_at.is_(None),
        ]
        if cursor:
            position = self._cursors.decode(cursor, scope=scope)
            conditions.append(
                tuple_(sort_day, TravelItinerary.id)
                < tuple_(
                    literal(date.fromisoformat(str(position["day"])), Date),
                    literal(uuid.UUID(str(position["id"])), Uuid),
                )
            )
        async with self._sessionmaker() as session:
            await self._require_premium(session, user_id)
            rows = list(
                (
                    await session.execute(
                        select(TravelItinerary, sort_day.label("day"))
                        .where(*conditions)
                        .order_by(sort_day.desc(), TravelItinerary.id.desc())
                        .limit(limit + 1)
                    )
                ).all()
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            data = await self._summaries(session, [r[0] for r in rows], user_id, preferences)
        last = rows[-1] if rows else None
        next_cursor = (
            self._cursors.encode({"day": last[1].isoformat(), "id": str(last[0].id)}, scope=scope)
            if has_more and last is not None
            else None
        )
        return ItinerarySummaryPage(
            data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more)
        )

    async def list_shared(
        self,
        user_id: uuid.UUID,
        *,
        cursor: str | None,
        limit: int,
        preferences: Sequence[str] = ("en",),
    ) -> ItinerarySummaryPage:
        """Itineraries others share with me (newest record first). Locked ones (their owner has
        no Premium) and blocked owners are left out, so a page may hold fewer than ``limit``."""
        scope = f"itineraries.shared.{user_id}"
        async with self._sessionmaker() as session:
            friends = await connections.connection_ids(session, user_id)
            tagged = (
                select(TravelItineraryVisit.itinerary_id)
                .join(
                    TravelItineraryCompanion,
                    TravelItineraryCompanion.visit_id == TravelItineraryVisit.id,
                )
                .where(TravelItineraryCompanion.user_id == user_id)
            )
            audience: list[ColumnElement[bool]] = [TravelItinerary.id.in_(tagged)]
            if friends:
                audience.append(
                    (TravelItinerary.privacy == "connections")
                    & TravelItinerary.owner_id.in_(list(friends))
                )
            conditions: list[ColumnElement[bool]] = [
                TravelItinerary.deleted_at.is_(None),
                TravelItinerary.owner_id != user_id,
                TravelItinerary.privacy != "private",
                or_(*audience),
            ]
            if cursor:
                position = self._cursors.decode(cursor, scope=scope)
                conditions.append(TravelItinerary.id < uuid.UUID(str(position["id"])))
            rows = list(
                await session.scalars(
                    select(TravelItinerary)
                    .where(*conditions)
                    .order_by(TravelItinerary.id.desc())
                    .limit(limit + 1)
                )
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            blocked = await trust_safety.blocked_ids(session, user_id)
            premium: dict[uuid.UUID, bool] = {}
            for owner_id in {r.owner_id for r in rows} - blocked:
                premium[owner_id] = await self._premium(session, owner_id)
            visible = [r for r in rows if premium.get(r.owner_id)]
            data = await self._summaries(session, visible, user_id, preferences)
        next_cursor = (
            self._cursors.encode({"id": str(rows[-1].id)}, scope=scope)
            if has_more and rows
            else None
        )
        return ItinerarySummaryPage(
            data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more)
        )

    async def _count_mine(self, session: AsyncSession, user_id: uuid.UUID) -> None:
        count = await session.scalar(
            select(func.count())
            .select_from(TravelItinerary)
            .where(TravelItinerary.owner_id == user_id, TravelItinerary.deleted_at.is_(None))
        )
        if (count or 0) >= MAX_ITINERARIES:
            raise AppError(ErrorCode.CONFLICT, f"You can keep up to {MAX_ITINERARIES} itineraries.")

    async def create(
        self,
        principal: Principal,
        request: CreateItineraryRequest,
        *,
        idempotency_key: uuid.UUID,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        async with self._sessionmaker() as session, session.begin():
            await self._require_premium(session, principal.user_id)
            replay = await platform.idempotency.claim(
                session,
                user_id=principal.user_id,
                key=idempotency_key,
                route=CREATE_ROUTE,
                payload=request.model_dump(mode="json"),
            )
            if replay is not None:
                return ItineraryOut.model_validate(replay.body)
            await self._count_mine(session, principal.user_id)
            itinerary = TravelItinerary(
                owner_id=principal.user_id,
                title=request.title.strip(),
                start_date=request.start_date,
                end_date=request.end_date,
                privacy=request.privacy,
                updated_at=self._clock.now(),
            )
            session.add(itinerary)
            await session.flush()
            await session.refresh(itinerary)
            out = await self._out(session, itinerary, principal.user_id, preferences)
            await platform.idempotency.complete(
                session,
                user_id=principal.user_id,
                key=idempotency_key,
                status=201,
                body=out.model_dump(mode="json"),
            )
            return out

    async def create_from_trip(
        self,
        principal: Principal,
        request: FromTripRequest,
        *,
        idempotency_key: uuid.UUID,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        """ "Add to my itinerary" on a trip I own: its title, dates and stops, privately."""
        async with self._sessionmaker() as session, session.begin():
            await self._require_premium(session, principal.user_id)
            replay = await platform.idempotency.claim(
                session,
                user_id=principal.user_id,
                key=idempotency_key,
                route=FROM_TRIP_ROUTE,
                payload=request.model_dump(mode="json"),
            )
            if replay is not None:
                return ItineraryOut.model_validate(replay.body)
            record = await trips.trip_record(session, request.trip_id, principal.user_id)
            if record is None:
                raise AppError(ErrorCode.NOT_FOUND, "Trip not found.")
            await self._count_mine(session, principal.user_id)
            itinerary = TravelItinerary(
                owner_id=principal.user_id,
                title=record.title,
                start_date=record.start_date,
                end_date=record.end_date,
                privacy="private",
                source_trip_id=record.id,
                updated_at=self._clock.now(),
            )
            session.add(itinerary)
            await session.flush()
            places = await destinations.place_summaries(
                session, [s.place_id for s in record.stops if s.place_id], ["en"]
            )
            centres = await destinations.centroids(
                session, [s.destination_id for s in record.stops if s.destination_id]
            )
            order = 0
            for stop in record.stops:
                if order >= MAX_VISITS:
                    break
                point: tuple[float, float] | None = None
                if stop.place_id is not None and stop.place_id in places:
                    location = places[stop.place_id].location
                    point = (location.lat, location.lng)
                elif stop.destination_id is not None:
                    point = centres.get(stop.destination_id)
                if point is None:
                    continue  # a place no longer in the catalog
                session.add(
                    TravelItineraryVisit(
                        itinerary_id=itinerary.id,
                        sort_order=order,
                        place_id=stop.place_id if stop.place_id in places else None,
                        destination_id=stop.destination_id,
                        lat=point[0],
                        lng=point[1],
                        arrived_on=stop.first_day,
                        left_on=stop.last_day,
                        updated_at=self._clock.now(),
                    )
                )
                order += 1
            await session.flush()
            await session.refresh(itinerary)
            out = await self._out(session, itinerary, principal.user_id, preferences)
            await platform.idempotency.complete(
                session,
                user_id=principal.user_id,
                key=idempotency_key,
                status=201,
                body=out.model_dump(mode="json"),
            )
            return out

    async def get(
        self,
        user_id: uuid.UUID,
        itinerary_id: uuid.UUID,
        *,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        async with self._sessionmaker() as session:
            itinerary = await self._readable(session, itinerary_id, user_id)
            return await self._out(session, itinerary, user_id, preferences)

    async def update(
        self,
        user_id: uuid.UUID,
        itinerary_id: uuid.UUID,
        request: UpdateItineraryRequest,
        *,
        if_match: str | None,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        sent = request.model_fields_set
        async with self._sessionmaker() as session, session.begin():
            itinerary = await self._owned(session, itinerary_id, user_id)
            _check_version(itinerary.version, if_match)
            if "title" in sent:
                if request.title is None:
                    raise _invalid("/title", "Give the itinerary a title.")
                itinerary.title = request.title.strip()
            if "privacy" in sent and request.privacy is not None:
                itinerary.privacy = request.privacy
            start = request.start_date if "start_date" in sent else itinerary.start_date
            end = request.end_date if "end_date" in sent else itinerary.end_date
            if start is not None and end is not None and start > end:
                raise _invalid("/end_date", "The last day comes on or after the first.")
            itinerary.start_date, itinerary.end_date = start, end
            self._touch(itinerary)
            await session.flush()
            return await self._out(session, itinerary, user_id, preferences)

    async def delete(self, user_id: uuid.UUID, itinerary_id: uuid.UUID) -> None:
        """Gone at once for everyone; the rows and photos are purged after 30 days."""
        async with self._sessionmaker() as session, session.begin():
            itinerary = await self._owned(session, itinerary_id, user_id)
            itinerary.deleted_at = self._clock.now()
            self._touch(itinerary)

    # ─────────────────────────────── visits ───────────────────────────────

    async def _visit(
        self, session: AsyncSession, itinerary: TravelItinerary, visit_id: uuid.UUID
    ) -> TravelItineraryVisit:
        visit = await session.get(TravelItineraryVisit, visit_id)
        if visit is None or visit.itinerary_id != itinerary.id:
            raise AppError(ErrorCode.NOT_FOUND, "Visit not found.")
        return visit

    async def add_visit(
        self,
        user_id: uuid.UUID,
        itinerary_id: uuid.UUID,
        request: VisitInput,
        *,
        if_match: str | None,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        async with self._sessionmaker() as session, session.begin():
            itinerary = await self._owned(session, itinerary_id, user_id)
            _check_version(itinerary.version, if_match)
            visits = await self._visits(session, [itinerary.id])
            if len(visits) >= MAX_VISITS:
                raise AppError(
                    ErrorCode.CONFLICT, f"An itinerary can have up to {MAX_VISITS} visits."
                )
            place_id, destination_id, lat, lng = await self._resolve_where(
                session,
                place_id=request.place_id,
                destination_id=request.destination_id,
                location=request.location,
            )
            position = (
                len(visits) if request.position is None else min(request.position, len(visits))
            )
            for visit in visits[position:]:
                visit.sort_order = visit.sort_order + 1
            await session.flush()
            session.add(
                TravelItineraryVisit(
                    itinerary_id=itinerary.id,
                    sort_order=position,
                    place_id=place_id,
                    destination_id=destination_id,
                    lat=lat,
                    lng=lng,
                    label=(request.label or "").strip() or None,
                    arrived_on=request.arrived_on,
                    left_on=request.left_on,
                    notes=request.notes,
                    updated_at=self._clock.now(),
                )
            )
            self._touch(itinerary)
            await session.flush()
            await self._renumber(session, itinerary.id)
            await session.flush()
            return await self._out(session, itinerary, user_id, preferences)

    async def _set_photos(
        self,
        session: AsyncSession,
        owner_id: uuid.UUID,
        visit: TravelItineraryVisit,
        photo_ids: Sequence[uuid.UUID],
    ) -> None:
        wanted = list(dict.fromkeys(photo_ids))
        if len(wanted) > MAX_PHOTOS:
            raise _invalid("/photo_ids", f"A visit can have up to {MAX_PHOTOS} photos.")
        current = list(
            await session.scalars(
                select(TravelItineraryPhoto.media_id).where(
                    TravelItineraryPhoto.visit_id == visit.id
                )
            )
        )
        new = [m for m in wanted if m not in current]
        usable = await media.usable_ids(session, owner_id, new, MEDIA_PURPOSE)
        elsewhere: set[uuid.UUID] = set()
        if new:
            elsewhere = set(
                await session.scalars(
                    select(TravelItineraryPhoto.media_id).where(
                        TravelItineraryPhoto.media_id.in_(new),
                        TravelItineraryPhoto.visit_id != visit.id,
                    )
                )
            )
        for index, media_id in enumerate(wanted):
            if media_id in new and (media_id not in usable or media_id in elsewhere):
                raise _invalid(f"/photo_ids/{index}", "Upload this photo for the itinerary first.")
        await session.execute(
            delete(TravelItineraryPhoto).where(TravelItineraryPhoto.visit_id == visit.id)
        )
        session.add_all(
            [
                TravelItineraryPhoto(visit_id=visit.id, media_id=m, position=i)
                for i, m in enumerate(wanted)
            ]
        )
        await session.flush()
        removed = [m for m in current if m not in wanted]
        await media.erase_assets(session, removed)

    async def _set_companions(
        self,
        session: AsyncSession,
        owner_id: uuid.UUID,
        visit: TravelItineraryVisit,
        companions: Sequence[CompanionInput],
    ) -> None:
        if len(companions) > MAX_COMPANIONS:
            raise _invalid("/companions", f"A visit can have up to {MAX_COMPANIONS} companions.")
        user_ids = [c.user_id for c in companions if c.user_id is not None]
        if owner_id in user_ids:
            raise _invalid("/companions", "You are already on your own itinerary.")
        if len(set(user_ids)) != len(user_ids):
            raise _invalid("/companions", "Each person can be added once.")
        connected = await connections.connected_ids(session, owner_id, user_ids)
        for user_id in user_ids:
            if user_id not in connected or await trust_safety.is_blocked(
                session, owner_id, user_id
            ):
                raise AppError(
                    ErrorCode.CONNECTION_REQUIRED,
                    "Only your connections can be added. Type a name for anyone else.",
                )
        await session.execute(
            delete(TravelItineraryCompanion).where(TravelItineraryCompanion.visit_id == visit.id)
        )
        await session.flush()
        session.add_all(
            [
                TravelItineraryCompanion(
                    visit_id=visit.id,
                    user_id=c.user_id,
                    name=c.name.strip() if c.name is not None else None,
                    position=i,
                )
                for i, c in enumerate(companions)
            ]
        )

    async def update_visit(
        self,
        user_id: uuid.UUID,
        itinerary_id: uuid.UUID,
        visit_id: uuid.UUID,
        request: VisitPatch,
        *,
        if_match: str | None,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        sent = request.model_fields_set
        async with self._sessionmaker() as session, session.begin():
            itinerary = await self._owned(session, itinerary_id, user_id)
            _check_version(itinerary.version, if_match)
            visit = await self._visit(session, itinerary, visit_id)
            if sent & {"place_id", "destination_id", "location"}:
                # Where it was is replaced as a whole.
                place_id, destination_id, lat, lng = await self._resolve_where(
                    session,
                    place_id=request.place_id,
                    destination_id=request.destination_id,
                    location=request.location,
                )
                visit.place_id, visit.destination_id = place_id, destination_id
                visit.lat, visit.lng = lat, lng
            if "label" in sent:
                visit.label = (request.label or "").strip() or None
            if "notes" in sent:
                visit.notes = request.notes or None
            arrived = request.arrived_on if "arrived_on" in sent else visit.arrived_on
            left = request.left_on if "left_on" in sent else visit.left_on
            if arrived is not None and left is not None and arrived > left:
                raise _invalid(
                    "/left_on", "The day you left comes on or after the day you arrived."
                )
            visit.arrived_on, visit.left_on = arrived, left
            if request.photo_ids is not None:
                await self._set_photos(session, user_id, visit, request.photo_ids)
            if request.companions is not None:
                await self._set_companions(session, user_id, visit, request.companions)
            visit.updated_at = self._clock.now()
            self._touch(itinerary)
            await session.flush()
            return await self._out(session, itinerary, user_id, preferences)

    async def delete_visit(
        self,
        user_id: uuid.UUID,
        itinerary_id: uuid.UUID,
        visit_id: uuid.UUID,
        *,
        if_match: str | None,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        async with self._sessionmaker() as session, session.begin():
            itinerary = await self._owned(session, itinerary_id, user_id)
            _check_version(itinerary.version, if_match)
            visit = await self._visit(session, itinerary, visit_id)
            photos = list(
                await session.scalars(
                    select(TravelItineraryPhoto.media_id).where(
                        TravelItineraryPhoto.visit_id == visit.id
                    )
                )
            )
            await session.delete(visit)
            await session.flush()
            await media.erase_assets(session, photos)
            await self._renumber(session, itinerary.id)
            self._touch(itinerary)
            await session.flush()
            return await self._out(session, itinerary, user_id, preferences)

    async def reorder(
        self,
        user_id: uuid.UUID,
        itinerary_id: uuid.UUID,
        request: ReorderVisitsRequest,
        *,
        if_match: str | None,
        preferences: Sequence[str] = ("en",),
    ) -> ItineraryOut:
        async with self._sessionmaker() as session, session.begin():
            itinerary = await self._owned(session, itinerary_id, user_id)
            _check_version(itinerary.version, if_match)
            visits = {v.id: v for v in await self._visits(session, [itinerary.id])}
            if len(request.visit_ids) != len(visits) or set(request.visit_ids) != set(visits):
                raise _invalid("/visit_ids", "Send every visit of the itinerary, once each.")
            for index, visit_id in enumerate(request.visit_ids):
                visits[visit_id].sort_order = index
            self._touch(itinerary)
            await session.flush()
            return await self._out(session, itinerary, user_id, preferences)


# ─────────────────────────────── for other modules ───────────────────────────────


async def purge_expired(session: AsyncSession) -> int:
    """Itineraries deleted by their owner 30 days ago, with their photos (docs/04 §14)."""
    gone = list(
        await session.scalars(
            select(TravelItinerary.id)
            .where(TravelItinerary.deleted_at < platform.ago(days=30))
            .limit(200)
        )
    )
    if not gone:
        return 0
    photos = list(
        await session.scalars(
            select(TravelItineraryPhoto.media_id)
            .join(TravelItineraryVisit, TravelItineraryVisit.id == TravelItineraryPhoto.visit_id)
            .where(TravelItineraryVisit.itinerary_id.in_(gone))
        )
    )
    await session.execute(delete(TravelItinerary).where(TravelItinerary.id.in_(gone)))
    await media.erase_assets(session, photos)
    return len(gone)


async def export_user_data(
    session: AsyncSession, user_id: uuid.UUID
) -> dict[str, list[dict[str, object]]]:
    """Personal-data export (BL-6.03; AUTH-011): every itinerary the user keeps, locked or not,
    and where others tagged them as a companion."""
    owned = select(TravelItinerary.id).where(TravelItinerary.owner_id == user_id)
    visits = select(TravelItineraryVisit.id).where(TravelItineraryVisit.itinerary_id.in_(owned))
    return {
        "travel_itineraries": await platform.export_rows(
            session, TravelItinerary, TravelItinerary.owner_id == user_id
        ),
        "travel_itinerary_visits": await platform.export_rows(
            session, TravelItineraryVisit, TravelItineraryVisit.itinerary_id.in_(owned)
        ),
        "travel_itinerary_photos": await platform.export_rows(
            session, TravelItineraryPhoto, TravelItineraryPhoto.visit_id.in_(visits)
        ),
        "travel_itinerary_companions": await platform.export_rows(
            session, TravelItineraryCompanion, TravelItineraryCompanion.visit_id.in_(visits)
        ),
        "travel_itinerary_tags": await platform.export_rows(
            session,
            TravelItineraryCompanion,
            TravelItineraryCompanion.user_id == user_id,
            exclude=("name",),
        ),
    }
