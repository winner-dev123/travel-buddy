"""``/v1/admin/guides`` and ``/v1/admin/audio-tours``: staff authoring of destination guides and
audio tours (BL-4.07; GUIDE-004, GUIDE-005, GUIDE-006).

Every route needs ``content.destinations.write`` (admin and above). Changes carry an audit
justification (ADM-009) and are audited in the same transaction. The rights of each narration file
are verified through ``POST /v1/admin/media/{id}/rights`` like editorial images.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.security.principal import Permission
from app.core.time import Clock
from app.modules.admin.deps import Staff, staff
from app.modules.admin.service import _audit
from app.modules.guides import service as guides
from app.modules.guides.schemas import (
    AdminAudioTour,
    AdminAudioTourCreate,
    AdminAudioTourList,
    AdminAudioTourStopsRequest,
    AdminAudioTourUpdate,
    AdminGuide,
    AdminGuideCreate,
    AdminGuideList,
    AdminGuideUpdate,
    ContentStatus,
)
from app.modules.media import service as media

router = APIRouter(prefix="/v1/admin", tags=["admin"])

Reader = Annotated[Staff, Depends(staff(Permission.CONTENT_DESTINATIONS_WRITE))]
Justified = Annotated[Staff, Depends(staff(Permission.CONTENT_DESTINATIONS_WRITE, justified=True))]
Limit = Annotated[int, Query(ge=1, le=100)]

authoring = guides.authoring


class ContentStaff:
    """Authoring operations; each runs in one transaction with its audit entry."""

    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        sign: media.Signer | None,
    ) -> None:
        """``sign`` gives staff short-lived links to listen to narration in any state."""
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._sign = sign

    # ─────────────────────────────── guides ───────────────────────────────

    async def guides(
        self, *, destination_id: uuid.UUID | None, status: str | None, limit: int
    ) -> AdminGuideList:
        async with self._sessionmaker() as session:
            return await authoring.list_guides(
                session, destination_id=destination_id, status=status, limit=limit
            )

    async def guide(self, guide_id: uuid.UUID) -> AdminGuide:
        async with self._sessionmaker() as session:
            return await authoring.get_guide(session, guide_id)

    async def create_guide(self, who: Staff, body: AdminGuideCreate) -> AdminGuide:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.create_guide(session, body, now=self._clock.now())
            _audit(session, who, "guide.created", "guide", out.id, **_guide_meta(out))
            return out

    async def update_guide(
        self, who: Staff, guide_id: uuid.UUID, body: AdminGuideUpdate
    ) -> AdminGuide:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.update_guide(session, guide_id, body, now=self._clock.now())
            _audit(
                session,
                who,
                "guide.updated",
                "guide",
                guide_id,
                **_guide_meta(out),
                fields=sorted(body.model_fields_set),
            )
            return out

    async def delete_guide(self, who: Staff, guide_id: uuid.UUID) -> None:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.delete_guide(session, guide_id)
            _audit(session, who, "guide.deleted", "guide", guide_id, **_guide_meta(out))

    async def new_guide_version(self, who: Staff, guide_id: uuid.UUID) -> AdminGuide:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.new_guide_version(session, guide_id, now=self._clock.now())
            _audit(
                session,
                who,
                "guide.version_created",
                "guide",
                out.id,
                **_guide_meta(out),
                from_guide_id=str(guide_id),
            )
            return out

    async def publish_guide(self, who: Staff, guide_id: uuid.UUID, *, publish: bool) -> AdminGuide:
        async with self._sessionmaker() as session, session.begin():
            now = self._clock.now()
            out = (
                await authoring.publish_guide(session, guide_id, now=now)
                if publish
                else await authoring.unpublish_guide(session, guide_id, now=now)
            )
            action = "guide.published" if publish else "guide.unpublished"
            _audit(session, who, action, "guide", guide_id, **_guide_meta(out))
            return out

    # ─────────────────────────────── audio tours ───────────────────────────────

    async def tours(
        self, *, destination_id: uuid.UUID | None, status: str | None, limit: int
    ) -> AdminAudioTourList:
        async with self._sessionmaker() as session:
            return await authoring.list_tours(
                session,
                destination_id=destination_id,
                status=status,
                limit=limit,
                sign=self._sign,
            )

    async def tour(self, tour_id: uuid.UUID) -> AdminAudioTour:
        async with self._sessionmaker() as session:
            return await authoring.get_tour(session, tour_id, sign=self._sign)

    async def create_tour(self, who: Staff, body: AdminAudioTourCreate) -> AdminAudioTour:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.create_tour(session, body, now=self._clock.now(), sign=self._sign)
            _audit(session, who, "audio_tour.created", "audio_tour", out.id, **_tour_meta(out))
            return out

    async def update_tour(
        self, who: Staff, tour_id: uuid.UUID, body: AdminAudioTourUpdate
    ) -> AdminAudioTour:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.update_tour(
                session, tour_id, body, now=self._clock.now(), sign=self._sign
            )
            _audit(
                session,
                who,
                "audio_tour.updated",
                "audio_tour",
                tour_id,
                **_tour_meta(out),
                fields=sorted(body.model_fields_set),
            )
            return out

    async def set_stops(
        self, who: Staff, tour_id: uuid.UUID, body: AdminAudioTourStopsRequest
    ) -> AdminAudioTour:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.set_stops(
                session, tour_id, body.stops, now=self._clock.now(), sign=self._sign
            )
            _audit(
                session,
                who,
                "audio_tour.stops_updated",
                "audio_tour",
                tour_id,
                **_tour_meta(out),
                stops=len(out.stops),
            )
            return out

    async def delete_tour(self, who: Staff, tour_id: uuid.UUID) -> None:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.get_tour(session, tour_id, sign=None)
            await authoring.delete_tour(session, tour_id)
            _audit(session, who, "audio_tour.deleted", "audio_tour", tour_id, **_tour_meta(out))

    async def new_tour_version(self, who: Staff, tour_id: uuid.UUID) -> AdminAudioTour:
        async with self._sessionmaker() as session, session.begin():
            out = await authoring.new_tour_version(
                session, tour_id, now=self._clock.now(), sign=self._sign
            )
            _audit(
                session,
                who,
                "audio_tour.version_created",
                "audio_tour",
                out.id,
                **_tour_meta(out),
                from_tour_id=str(tour_id),
            )
            return out

    async def publish_tour(
        self, who: Staff, tour_id: uuid.UUID, *, publish: bool
    ) -> AdminAudioTour:
        async with self._sessionmaker() as session, session.begin():
            now = self._clock.now()
            out = (
                await authoring.publish_tour(session, tour_id, now=now, sign=self._sign)
                if publish
                else await authoring.unpublish_tour(session, tour_id, now=now, sign=self._sign)
            )
            action = "audio_tour.published" if publish else "audio_tour.unpublished"
            _audit(session, who, action, "audio_tour", tour_id, **_tour_meta(out))
            return out


def _guide_meta(out: AdminGuide) -> dict[str, Any]:
    return {
        "destination_id": str(out.destination_id),
        "slug": out.slug,
        "locale": out.locale,
        "version": out.version,
    }


def _tour_meta(out: AdminAudioTour) -> dict[str, Any]:
    return {
        "destination_id": str(out.destination_id),
        "slug": out.slug,
        "locale": out.locale,
        "version": out.version,
    }


def _content(request: Request) -> ContentStaff:
    service: ContentStaff = request.app.state.content_staff
    return service


def _no_store(model: AdminGuide | AdminAudioTour, code: int = status.HTTP_200_OK) -> JSONResponse:
    # Staff responses carry signed narration links: never cached.
    return JSONResponse(
        model.model_dump(mode="json"), status_code=code, headers={"Cache-Control": "no-store"}
    )


# ─────────────────────────────── guides ───────────────────────────────


@router.get("/guides", response_model=AdminGuideList)
async def admin_list_guides(
    request: Request,
    _who: Reader,
    destination_id: uuid.UUID | None = None,
    status_filter: Annotated[ContentStatus | None, Query(alias="status")] = None,
    limit: Limit = 50,
) -> AdminGuideList:
    return await _content(request).guides(
        destination_id=destination_id, status=status_filter, limit=limit
    )


@router.post("/guides", status_code=status.HTTP_201_CREATED, response_model=AdminGuide)
async def admin_create_guide(
    body: AdminGuideCreate, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).create_guide(who, body), status.HTTP_201_CREATED)


@router.get("/guides/{guide_id}", response_model=AdminGuide)
async def admin_get_guide(guide_id: uuid.UUID, request: Request, _who: Reader) -> JSONResponse:
    return _no_store(await _content(request).guide(guide_id))


@router.patch("/guides/{guide_id}", response_model=AdminGuide)
async def admin_update_guide(
    guide_id: uuid.UUID, body: AdminGuideUpdate, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).update_guide(who, guide_id, body))


@router.delete("/guides/{guide_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_guide(guide_id: uuid.UUID, request: Request, who: Justified) -> Response:
    await _content(request).delete_guide(who, guide_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/guides/{guide_id}/versions", status_code=status.HTTP_201_CREATED, response_model=AdminGuide
)
async def admin_create_guide_version(
    guide_id: uuid.UUID, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(
        await _content(request).new_guide_version(who, guide_id), status.HTTP_201_CREATED
    )


@router.post("/guides/{guide_id}/publish", response_model=AdminGuide)
async def admin_publish_guide(
    guide_id: uuid.UUID, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).publish_guide(who, guide_id, publish=True))


@router.post("/guides/{guide_id}/unpublish", response_model=AdminGuide)
async def admin_unpublish_guide(
    guide_id: uuid.UUID, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).publish_guide(who, guide_id, publish=False))


# ─────────────────────────────── audio tours ───────────────────────────────


@router.get("/audio-tours", response_model=AdminAudioTourList)
async def admin_list_audio_tours(
    request: Request,
    _who: Reader,
    destination_id: uuid.UUID | None = None,
    status_filter: Annotated[ContentStatus | None, Query(alias="status")] = None,
    limit: Limit = 50,
) -> JSONResponse:
    out = await _content(request).tours(
        destination_id=destination_id, status=status_filter, limit=limit
    )
    return JSONResponse(out.model_dump(mode="json"), headers={"Cache-Control": "no-store"})


@router.post("/audio-tours", status_code=status.HTTP_201_CREATED, response_model=AdminAudioTour)
async def admin_create_audio_tour(
    body: AdminAudioTourCreate, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).create_tour(who, body), status.HTTP_201_CREATED)


@router.get("/audio-tours/{tour_id}", response_model=AdminAudioTour)
async def admin_get_audio_tour(tour_id: uuid.UUID, request: Request, _who: Reader) -> JSONResponse:
    return _no_store(await _content(request).tour(tour_id))


@router.patch("/audio-tours/{tour_id}", response_model=AdminAudioTour)
async def admin_update_audio_tour(
    tour_id: uuid.UUID, body: AdminAudioTourUpdate, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).update_tour(who, tour_id, body))


@router.delete("/audio-tours/{tour_id}", status_code=status.HTTP_204_NO_CONTENT)
async def admin_delete_audio_tour(tour_id: uuid.UUID, request: Request, who: Justified) -> Response:
    await _content(request).delete_tour(who, tour_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/audio-tours/{tour_id}/stops", response_model=AdminAudioTour)
async def admin_set_audio_tour_stops(
    tour_id: uuid.UUID, body: AdminAudioTourStopsRequest, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).set_stops(who, tour_id, body))


@router.post(
    "/audio-tours/{tour_id}/versions",
    status_code=status.HTTP_201_CREATED,
    response_model=AdminAudioTour,
)
async def admin_create_audio_tour_version(
    tour_id: uuid.UUID, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(
        await _content(request).new_tour_version(who, tour_id), status.HTTP_201_CREATED
    )


@router.post("/audio-tours/{tour_id}/publish", response_model=AdminAudioTour)
async def admin_publish_audio_tour(
    tour_id: uuid.UUID, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).publish_tour(who, tour_id, publish=True))


@router.post("/audio-tours/{tour_id}/unpublish", response_model=AdminAudioTour)
async def admin_unpublish_audio_tour(
    tour_id: uuid.UUID, request: Request, who: Justified
) -> JSONResponse:
    return _no_store(await _content(request).publish_tour(who, tour_id, publish=False))
