"""Staff authoring of guides and audio tours (BL-4.07; GUIDE-004, GUIDE-005, GUIDE-006).

Content keeps the versioned model of the tables: a guide (or tour) is ``(destination, locale,
slug)`` and each row is one version of it.

* **Create** starts version 1 as a ``draft``. Only drafts can be edited or discarded.
* **New version** copies any non-draft version (stops included) into the next version as a draft;
  one draft per guide or tour at a time.
* **Publish** checks the draft (summary or description, sections or stops, narration that finished
  processing with verified rights, catalog places, product for purchasable content, unexpired
  rights) and retires the previously published version. **Unpublish** retires a published one.
* Stop lengths come from their audio files; the geofence radius is only ever evaluated on the
  device (GUIDE-005: no location reaches the server).

Every function runs inside the caller's transaction; the admin module checks the staff permission
and writes the audit entry with the justification.
"""

from __future__ import annotations

import math
import uuid
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode, FieldError
from app.modules.billing import service as billing
from app.modules.destinations import service as destinations
from app.modules.guides.models import AudioTour, AudioTourStop, DestinationGuide
from app.modules.guides.schemas import (
    AdminAudioTour,
    AdminAudioTourCreate,
    AdminAudioTourList,
    AdminAudioTourStop,
    AdminAudioTourUpdate,
    AdminGuide,
    AdminGuideCreate,
    AdminGuideList,
    AdminGuideUpdate,
    AdminStopInput,
    GuideSection,
)
from app.modules.media import service as media

Content = DestinationGuide | AudioTour


def _not_found(what: str) -> AppError:
    return AppError(ErrorCode.NOT_FOUND, f"{what} not found.")


def _invalid(message: str, errors: Sequence[FieldError]) -> AppError:
    return AppError(ErrorCode.VALIDATION_FAILED, message, errors=list(errors))


def _field(field: str, code: str, message: str) -> FieldError:
    return FieldError(field=field, code=code, message=message)


def _require_draft(row: Content) -> None:
    if row.status != "draft":
        raise AppError(
            ErrorCode.CONFLICT,
            f"This version is {row.status}: start a new version to change it.",
        )


async def _check_destination(session: AsyncSession, destination_id: uuid.UUID) -> None:
    if not await destinations.is_active(session, destination_id):
        raise _not_found("Destination")


async def _check_product(session: AsyncSession, product_id: uuid.UUID | None) -> None:
    if product_id is None:
        return
    if product_id not in {p.id for p in await billing.admin_products(session)}:
        raise _invalid(
            "Unknown product.",
            [_field("product_id", "unknown_product", "No product has this id.")],
        )


async def _taken(
    session: AsyncSession, model: type[Content], destination_id: uuid.UUID, locale: str, slug: str
) -> bool:
    found = await session.scalar(
        select(model.id)
        .where(model.destination_id == destination_id, model.locale == locale, model.slug == slug)
        .limit(1)
    )
    return found is not None


def _family(model: type[Content], row: Content) -> list[Any]:
    return [
        model.destination_id == row.destination_id,
        model.locale == row.locale,
        model.slug == row.slug,
    ]


async def _next_version(session: AsyncSession, model: type[Content], row: Content) -> int:
    """Locks the whole family (so two staff can't start the same version) and refuses a second
    draft."""
    family = (
        await session.execute(
            select(model.status, model.version).where(*_family(model, row)).with_for_update()
        )
    ).all()
    if any(status == "draft" for status, _ in family):
        raise AppError(ErrorCode.CONFLICT, "There is already a draft of this: edit that one.")
    return max(int(version) for _, version in family) + 1


async def _retire_published(
    session: AsyncSession, model: type[Content], row: Content, now: datetime
) -> None:
    await session.execute(
        update(model)
        .where(*_family(model, row), model.id != row.id, model.status == "published")
        .values(status="retired", updated_at=now)
    )


def _common_problems(row: Content, now: datetime) -> list[FieldError]:
    problems: list[FieldError] = []
    if row.tier == "purchasable" and row.product_id is None:
        problems.append(
            _field("product_id", "product_required", "Purchasable content needs its product.")
        )
    if row.rights_expire_at is not None and row.rights_expire_at <= now:
        problems.append(
            _field("rights_expire_at", "rights_expired", "The rights to this content have expired.")
        )
    return problems


# ─────────────────────────────── guides ───────────────────────────────


def _guide_out(row: DestinationGuide) -> AdminGuide:
    return AdminGuide(
        id=row.id,
        destination_id=row.destination_id,
        slug=row.slug,
        locale=row.locale,
        version=row.version,
        status=row.status,  # type: ignore[arg-type]
        title=row.title,
        summary=row.summary,
        sections=[GuideSection.model_validate(section) for section in row.content],
        tier=row.tier,  # type: ignore[arg-type]
        product_id=row.product_id,
        content_license=row.content_license,
        attribution=row.attribution,
        rights_expire_at=row.rights_expire_at,
        published_at=row.published_at,
        updated_at=row.updated_at,
    )


def _sections(sections: Sequence[GuideSection]) -> list[dict[str, Any]]:
    return [section.model_dump(mode="json", exclude_none=True) for section in sections]


async def _guide(
    session: AsyncSession, guide_id: uuid.UUID, *, lock: bool = False
) -> DestinationGuide:
    query = select(DestinationGuide).where(DestinationGuide.id == guide_id)
    row = await session.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise _not_found("Guide")
    return row


async def _refresh_has_guides(session: AsyncSession, destination_id: uuid.UUID) -> None:
    published = await session.scalar(
        select(DestinationGuide.id)
        .where(
            DestinationGuide.destination_id == destination_id,
            DestinationGuide.status == "published",
        )
        .limit(1)
    )
    await destinations.set_has_guides(session, destination_id, published is not None)


async def list_guides(
    session: AsyncSession,
    *,
    destination_id: uuid.UUID | None,
    status: str | None,
    limit: int,
) -> AdminGuideList:
    query = select(DestinationGuide)
    if destination_id is not None:
        query = query.where(DestinationGuide.destination_id == destination_id)
    if status is not None:
        query = query.where(DestinationGuide.status == status)
    rows = await session.scalars(
        query.order_by(DestinationGuide.updated_at.desc(), DestinationGuide.id.desc()).limit(limit)
    )
    return AdminGuideList(data=[_guide_out(row) for row in rows])


async def get_guide(session: AsyncSession, guide_id: uuid.UUID) -> AdminGuide:
    return _guide_out(await _guide(session, guide_id))


async def create_guide(
    session: AsyncSession, body: AdminGuideCreate, *, now: datetime
) -> AdminGuide:
    await _check_destination(session, body.destination_id)
    await _check_product(session, body.product_id)
    if await _taken(session, DestinationGuide, body.destination_id, body.locale, body.slug):
        raise AppError(
            ErrorCode.CONFLICT,
            "This destination already has a guide with this slug in this language.",
        )
    row = DestinationGuide(
        destination_id=body.destination_id,
        slug=body.slug,
        locale=body.locale,
        title=body.title,
        summary=body.summary,
        content=_sections(body.sections),
        tier=body.tier,
        product_id=body.product_id,
        status="draft",
        version=1,
        content_license=body.content_license,
        attribution=body.attribution,
        rights_expire_at=body.rights_expire_at,
        updated_at=now,
    )
    session.add(row)
    await session.flush()
    return _guide_out(row)


async def update_guide(
    session: AsyncSession, guide_id: uuid.UUID, body: AdminGuideUpdate, *, now: datetime
) -> AdminGuide:
    row = await _guide(session, guide_id, lock=True)
    _require_draft(row)
    changes = body.model_dump(exclude_unset=True)
    if "product_id" in changes:
        await _check_product(session, body.product_id)
    for name in changes:
        if name == "sections":
            row.content = _sections(body.sections or [])
        else:
            setattr(row, name, getattr(body, name))
    row.updated_at = now
    await session.flush()
    return _guide_out(row)


async def delete_guide(session: AsyncSession, guide_id: uuid.UUID) -> AdminGuide:
    row = await _guide(session, guide_id, lock=True)
    _require_draft(row)
    out = _guide_out(row)
    await session.execute(delete(DestinationGuide).where(DestinationGuide.id == row.id))
    return out


async def new_guide_version(
    session: AsyncSession, guide_id: uuid.UUID, *, now: datetime
) -> AdminGuide:
    source = await _guide(session, guide_id)
    version = await _next_version(session, DestinationGuide, source)
    row = DestinationGuide(
        destination_id=source.destination_id,
        slug=source.slug,
        locale=source.locale,
        title=source.title,
        summary=source.summary,
        content=list(source.content),
        tier=source.tier,
        product_id=source.product_id,
        status="draft",
        version=version,
        content_license=source.content_license,
        attribution=source.attribution,
        rights_expire_at=source.rights_expire_at,
        updated_at=now,
    )
    session.add(row)
    await session.flush()
    return _guide_out(row)


async def publish_guide(session: AsyncSession, guide_id: uuid.UUID, *, now: datetime) -> AdminGuide:
    row = await _guide(session, guide_id, lock=True)
    _require_draft(row)
    await _next_version_lock(session, DestinationGuide, row)
    problems: list[FieldError] = []
    if not row.summary.strip():
        problems.append(_field("summary", "summary_required", "Write a summary."))
    if not row.content:
        problems.append(_field("sections", "sections_required", "Add at least one section."))
    sections = [GuideSection.model_validate(section) for section in row.content]
    mentioned = {p for section in sections for p in section.place_ids}
    found = await destinations.place_summaries(session, list(mentioned), [row.locale])
    for index, section in enumerate(sections):
        if any(p not in found for p in section.place_ids):
            problems.append(
                _field(
                    f"sections/{index}/place_ids",
                    "unknown_place",
                    "A place in this section is not in the catalog.",
                )
            )
    problems += _common_problems(row, now)
    if problems:
        raise _invalid("This guide isn't ready to publish.", problems)
    await _retire_published(session, DestinationGuide, row, now)
    row.status = "published"
    row.published_at = now
    row.updated_at = now
    await session.flush()
    await _refresh_has_guides(session, row.destination_id)
    return _guide_out(row)


async def unpublish_guide(
    session: AsyncSession, guide_id: uuid.UUID, *, now: datetime
) -> AdminGuide:
    row = await _guide(session, guide_id, lock=True)
    if row.status != "published":
        raise AppError(ErrorCode.CONFLICT, f"This version is {row.status}, not published.")
    row.status = "retired"
    row.updated_at = now
    await session.flush()
    await _refresh_has_guides(session, row.destination_id)
    return _guide_out(row)


async def _next_version_lock(session: AsyncSession, model: type[Content], row: Content) -> None:
    """Publishing locks the family too, so two versions are never published at once."""
    await session.execute(select(model.id).where(*_family(model, row)).with_for_update())


# ─────────────────────────────── audio tours ───────────────────────────────


async def _tour(session: AsyncSession, tour_id: uuid.UUID, *, lock: bool = False) -> AudioTour:
    query = select(AudioTour).where(AudioTour.id == tour_id)
    row = await session.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise _not_found("Audio tour")
    return row


async def _stops(session: AsyncSession, tour_ids: Sequence[uuid.UUID]) -> list[AudioTourStop]:
    if not tour_ids:
        return []
    return list(
        await session.scalars(
            select(AudioTourStop)
            .where(AudioTourStop.tour_id.in_(list(tour_ids)))
            .order_by(AudioTourStop.tour_id, AudioTourStop.sort_order)
        )
    )


async def _tours_out(
    session: AsyncSession, rows: Sequence[AudioTour], *, sign: media.Signer | None
) -> list[AdminAudioTour]:
    stops = await _stops(session, [row.id for row in rows])
    locales = [*sorted({row.locale for row in rows}), "en"]
    places = await destinations.place_summaries(session, [s.place_id for s in stops], locales)
    audio = await media.narration_assets(
        session, [s.audio_media_id for s in stops if s.audio_media_id is not None], sign=sign
    )
    by_tour: dict[uuid.UUID, list[AdminAudioTourStop]] = {row.id: [] for row in rows}
    for stop in stops:
        by_tour[stop.tour_id].append(
            AdminAudioTourStop(
                id=stop.id,
                sort_order=stop.sort_order,
                place_id=stop.place_id,
                place=places.get(stop.place_id),
                title=stop.title,
                transcript=stop.transcript,
                trigger_radius_m=stop.trigger_radius_m,
                duration_s=stop.duration_s,
                audio=audio.get(stop.audio_media_id) if stop.audio_media_id else None,
            )
        )
    return [
        AdminAudioTour(
            id=row.id,
            destination_id=row.destination_id,
            guide_id=row.guide_id,
            slug=row.slug,
            locale=row.locale,
            version=row.version,
            status=row.status,  # type: ignore[arg-type]
            title=row.title,
            description=row.description,
            tier=row.tier,  # type: ignore[arg-type]
            product_id=row.product_id,
            content_license=row.content_license,
            rights_expire_at=row.rights_expire_at,
            published_at=row.published_at,
            updated_at=row.updated_at,
            total_duration_s=sum(stop.duration_s for stop in by_tour[row.id]),
            stops=by_tour[row.id],
        )
        for row in rows
    ]


async def _tour_out(
    session: AsyncSession, row: AudioTour, *, sign: media.Signer | None
) -> AdminAudioTour:
    [out] = await _tours_out(session, [row], sign=sign)
    return out


async def _check_guide(
    session: AsyncSession, guide_id: uuid.UUID | None, destination_id: uuid.UUID
) -> None:
    if guide_id is None:
        return
    found = await session.scalar(
        select(DestinationGuide.id).where(
            DestinationGuide.id == guide_id, DestinationGuide.destination_id == destination_id
        )
    )
    if found is None:
        raise _invalid(
            "Unknown guide.",
            [_field("guide_id", "unknown_guide", "No guide of this destination has this id.")],
        )


async def list_tours(
    session: AsyncSession,
    *,
    destination_id: uuid.UUID | None,
    status: str | None,
    limit: int,
    sign: media.Signer | None,
) -> AdminAudioTourList:
    query = select(AudioTour)
    if destination_id is not None:
        query = query.where(AudioTour.destination_id == destination_id)
    if status is not None:
        query = query.where(AudioTour.status == status)
    rows = list(
        await session.scalars(
            query.order_by(AudioTour.updated_at.desc(), AudioTour.id.desc()).limit(limit)
        )
    )
    return AdminAudioTourList(data=await _tours_out(session, rows, sign=sign))


async def get_tour(
    session: AsyncSession, tour_id: uuid.UUID, *, sign: media.Signer | None
) -> AdminAudioTour:
    return await _tour_out(session, await _tour(session, tour_id), sign=sign)


async def create_tour(
    session: AsyncSession,
    body: AdminAudioTourCreate,
    *,
    now: datetime,
    sign: media.Signer | None,
) -> AdminAudioTour:
    await _check_destination(session, body.destination_id)
    await _check_product(session, body.product_id)
    await _check_guide(session, body.guide_id, body.destination_id)
    if await _taken(session, AudioTour, body.destination_id, body.locale, body.slug):
        raise AppError(
            ErrorCode.CONFLICT,
            "This destination already has an audio tour with this slug in this language.",
        )
    row = AudioTour(
        destination_id=body.destination_id,
        guide_id=body.guide_id,
        slug=body.slug,
        locale=body.locale,
        title=body.title,
        description=body.description,
        tier=body.tier,
        product_id=body.product_id,
        status="draft",
        version=1,
        content_license=body.content_license,
        rights_expire_at=body.rights_expire_at,
        updated_at=now,
    )
    session.add(row)
    await session.flush()
    return await _tour_out(session, row, sign=sign)


async def update_tour(
    session: AsyncSession,
    tour_id: uuid.UUID,
    body: AdminAudioTourUpdate,
    *,
    now: datetime,
    sign: media.Signer | None,
) -> AdminAudioTour:
    row = await _tour(session, tour_id, lock=True)
    _require_draft(row)
    changes = body.model_dump(exclude_unset=True)
    if "product_id" in changes:
        await _check_product(session, body.product_id)
    if "guide_id" in changes:
        await _check_guide(session, body.guide_id, row.destination_id)
    for name in changes:
        setattr(row, name, getattr(body, name))
    row.updated_at = now
    await session.flush()
    return await _tour_out(session, row, sign=sign)


async def delete_tour(session: AsyncSession, tour_id: uuid.UUID) -> None:
    row = await _tour(session, tour_id, lock=True)
    _require_draft(row)
    await session.execute(delete(AudioTourStop).where(AudioTourStop.tour_id == row.id))
    await session.execute(delete(AudioTour).where(AudioTour.id == row.id))


def _seconds(duration_ms: int | None) -> int:
    return math.ceil(duration_ms / 1000) if duration_ms else 0


async def set_stops(
    session: AsyncSession,
    tour_id: uuid.UUID,
    stops: Sequence[AdminStopInput],
    *,
    now: datetime,
    sign: media.Signer | None,
) -> AdminAudioTour:
    row = await _tour(session, tour_id, lock=True)
    _require_draft(row)
    places = await destinations.place_summaries(
        session, [s.place_id for s in stops], [row.locale, "en"]
    )
    audio = await media.narration_assets(
        session, [s.audio_media_id for s in stops if s.audio_media_id is not None], sign=None
    )
    problems: list[FieldError] = []
    for index, stop in enumerate(stops):
        if stop.place_id not in places:
            problems.append(
                _field(
                    f"stops/{index}/place_id", "unknown_place", "This place is not in the catalog."
                )
            )
        if stop.audio_media_id is not None and not await media.is_narration(
            session, stop.audio_media_id
        ):
            problems.append(
                _field(
                    f"stops/{index}/audio_media_id",
                    "not_editorial_audio",
                    "Upload this stop's audio as tour narration.",
                )
            )
    if problems:
        raise _invalid("Some stops can't be saved.", problems)
    # Core statements, not ORM deletes: the old stops must be gone before the new ones take
    # their positions (``tour_id, sort_order`` is unique).
    await session.execute(delete(AudioTourStop).where(AudioTourStop.tour_id == row.id))
    session.add_all(
        AudioTourStop(
            tour_id=row.id,
            sort_order=index,
            place_id=stop.place_id,
            title=stop.title,
            audio_media_id=stop.audio_media_id,
            transcript=stop.transcript,
            trigger_radius_m=stop.trigger_radius_m,
            duration_s=_seconds(audio[stop.audio_media_id].duration_ms)
            if stop.audio_media_id in audio
            else 0,
        )
        for index, stop in enumerate(stops)
    )
    row.updated_at = now
    await session.flush()
    return await _tour_out(session, row, sign=sign)


async def new_tour_version(
    session: AsyncSession, tour_id: uuid.UUID, *, now: datetime, sign: media.Signer | None
) -> AdminAudioTour:
    source = await _tour(session, tour_id)
    version = await _next_version(session, AudioTour, source)
    row = AudioTour(
        destination_id=source.destination_id,
        guide_id=source.guide_id,
        slug=source.slug,
        locale=source.locale,
        title=source.title,
        description=source.description,
        tier=source.tier,
        product_id=source.product_id,
        status="draft",
        version=version,
        content_license=source.content_license,
        rights_expire_at=source.rights_expire_at,
        updated_at=now,
    )
    session.add(row)
    await session.flush()
    session.add_all(
        AudioTourStop(
            tour_id=row.id,
            sort_order=stop.sort_order,
            place_id=stop.place_id,
            title=stop.title,
            audio_media_id=stop.audio_media_id,
            transcript=stop.transcript,
            trigger_radius_m=stop.trigger_radius_m,
            duration_s=stop.duration_s,
        )
        for stop in await _stops(session, [source.id])
    )
    await session.flush()
    return await _tour_out(session, row, sign=sign)


async def publish_tour(
    session: AsyncSession, tour_id: uuid.UUID, *, now: datetime, sign: media.Signer | None
) -> AdminAudioTour:
    row = await _tour(session, tour_id, lock=True)
    _require_draft(row)
    await _next_version_lock(session, AudioTour, row)
    stops = await _stops(session, [row.id])
    problems: list[FieldError] = []
    if not row.description.strip():
        problems.append(_field("description", "description_required", "Write a description."))
    if not stops:
        problems.append(_field("stops", "stops_required", "Add at least one stop."))
    places = await destinations.place_summaries(
        session, [s.place_id for s in stops], [row.locale, "en"]
    )
    audio = await media.narration_assets(
        session, [s.audio_media_id for s in stops if s.audio_media_id is not None], sign=None
    )
    for index, stop in enumerate(stops):
        where = f"stops/{index}"
        if stop.place_id not in places:
            problems.append(_field(where, "unknown_place", "This place is not in the catalog."))
        if stop.audio_media_id is None:
            problems.append(_field(where, "audio_missing", "Upload this stop's audio."))
            continue
        problem = await media.narration_problem(session, stop.audio_media_id)
        if problem is not None:
            problems.append(_field(where, problem, _AUDIO_PROBLEMS[problem]))
        elif stop.audio_media_id in audio:
            # The file's real length, whatever was known when the stop was saved.
            stop.duration_s = _seconds(audio[stop.audio_media_id].duration_ms)
    problems += _common_problems(row, now)
    if problems:
        raise _invalid("This audio tour isn't ready to publish.", problems)
    await _retire_published(session, AudioTour, row, now)
    row.status = "published"
    row.published_at = now
    row.updated_at = now
    await session.flush()
    return await _tour_out(session, row, sign=sign)


_AUDIO_PROBLEMS = {
    "not_editorial_audio": "Upload this stop's audio as tour narration.",
    "audio_not_ready": "This stop's audio is still processing (or was rejected).",
    "rights_not_verified": "Verify the rights of this stop's audio first.",
}


async def unpublish_tour(
    session: AsyncSession, tour_id: uuid.UUID, *, now: datetime, sign: media.Signer | None
) -> AdminAudioTour:
    row = await _tour(session, tour_id, lock=True)
    if row.status != "published":
        raise AppError(ErrorCode.CONFLICT, f"This version is {row.status}, not published.")
    row.status = "retired"
    row.updated_at = now
    await session.flush()
    return await _tour_out(session, row, sign=sign)
