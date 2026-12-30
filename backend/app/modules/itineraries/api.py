"""``/v1/itineraries``: the travel itinerary, a Premium record of trips taken (ADR-0043)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from fastapi.responses import JSONResponse

from app.core.feature_flags import Flag, gate
from app.core.i18n import parse_accept_language
from app.core.security.authn import get_principal
from app.core.security.principal import Principal
from app.modules.itineraries.schemas import (
    CreateItineraryRequest,
    FromTripRequest,
    ItineraryOut,
    ItinerarySummaryPage,
    ReorderVisitsRequest,
    UpdateItineraryRequest,
    VisitInput,
    VisitPatch,
)
from app.modules.itineraries.service import ItineraryService

router = APIRouter(
    prefix="/v1/itineraries", tags=["itineraries"], dependencies=gate(Flag.ITINERARIES)
)

CurrentPrincipal = Annotated[Principal, Depends(get_principal)]
IfMatch = Annotated[str | None, Header(alias="If-Match")]
AcceptLanguage = Annotated[str | None, Header(alias="Accept-Language", max_length=200)]
IdempotencyKey = Annotated[uuid.UUID, Header(alias="Idempotency-Key")]
Cursor = Annotated[str | None, Query(max_length=1024)]
Limit = Annotated[int, Query(ge=1, le=100)]


def _service(request: Request) -> ItineraryService:
    service: ItineraryService = request.app.state.itinerary_service
    return service


def _languages(header: str | None) -> list[str]:
    return parse_accept_language(header) or ["en"]


def _tagged(itinerary: ItineraryOut, status_code: int = 200) -> JSONResponse:
    return JSONResponse(
        itinerary.model_dump(mode="json"),
        status_code=status_code,
        headers={"ETag": f'"{itinerary.version}"', "Cache-Control": "no-store"},
    )


@router.get("", response_model=ItinerarySummaryPage)
async def list_my_itineraries(
    request: Request,
    principal: CurrentPrincipal,
    response: Response,
    cursor: Cursor = None,
    limit: Limit = 20,
    accept_language: AcceptLanguage = None,
) -> ItinerarySummaryPage:
    response.headers["Cache-Control"] = "no-store"
    return await _service(request).list_mine(
        principal.user_id, cursor=cursor, limit=limit, preferences=_languages(accept_language)
    )


@router.get("/shared", response_model=ItinerarySummaryPage)
async def list_shared_itineraries(
    request: Request,
    principal: CurrentPrincipal,
    response: Response,
    cursor: Cursor = None,
    limit: Limit = 20,
    accept_language: AcceptLanguage = None,
) -> ItinerarySummaryPage:
    response.headers["Cache-Control"] = "no-store"
    return await _service(request).list_shared(
        principal.user_id, cursor=cursor, limit=limit, preferences=_languages(accept_language)
    )


@router.post("", status_code=status.HTTP_201_CREATED, response_model=ItineraryOut)
async def create_itinerary(
    body: CreateItineraryRequest,
    request: Request,
    principal: CurrentPrincipal,
    idempotency_key: IdempotencyKey,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    itinerary = await _service(request).create(
        principal, body, idempotency_key=idempotency_key, preferences=_languages(accept_language)
    )
    return _tagged(itinerary, status.HTTP_201_CREATED)


@router.post("/from-trip", status_code=status.HTTP_201_CREATED, response_model=ItineraryOut)
async def create_itinerary_from_trip(
    body: FromTripRequest,
    request: Request,
    principal: CurrentPrincipal,
    idempotency_key: IdempotencyKey,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    itinerary = await _service(request).create_from_trip(
        principal, body, idempotency_key=idempotency_key, preferences=_languages(accept_language)
    )
    return _tagged(itinerary, status.HTTP_201_CREATED)


@router.get("/{itinerary_id}", response_model=ItineraryOut)
async def get_itinerary(
    itinerary_id: uuid.UUID,
    request: Request,
    principal: CurrentPrincipal,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    return _tagged(
        await _service(request).get(
            principal.user_id, itinerary_id, preferences=_languages(accept_language)
        )
    )


@router.patch("/{itinerary_id}", response_model=ItineraryOut)
async def update_itinerary(
    itinerary_id: uuid.UUID,
    body: UpdateItineraryRequest,
    request: Request,
    principal: CurrentPrincipal,
    if_match: IfMatch = None,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    return _tagged(
        await _service(request).update(
            principal.user_id,
            itinerary_id,
            body,
            if_match=if_match,
            preferences=_languages(accept_language),
        )
    )


@router.delete("/{itinerary_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_itinerary(
    itinerary_id: uuid.UUID, request: Request, principal: CurrentPrincipal
) -> Response:
    await _service(request).delete(principal.user_id, itinerary_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{itinerary_id}/visits", status_code=status.HTTP_201_CREATED, response_model=ItineraryOut
)
async def add_itinerary_visit(
    itinerary_id: uuid.UUID,
    body: VisitInput,
    request: Request,
    principal: CurrentPrincipal,
    if_match: IfMatch = None,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    itinerary = await _service(request).add_visit(
        principal.user_id,
        itinerary_id,
        body,
        if_match=if_match,
        preferences=_languages(accept_language),
    )
    return _tagged(itinerary, status.HTTP_201_CREATED)


@router.put("/{itinerary_id}/visits/order", response_model=ItineraryOut)
async def reorder_itinerary_visits(
    itinerary_id: uuid.UUID,
    body: ReorderVisitsRequest,
    request: Request,
    principal: CurrentPrincipal,
    if_match: IfMatch = None,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    return _tagged(
        await _service(request).reorder(
            principal.user_id,
            itinerary_id,
            body,
            if_match=if_match,
            preferences=_languages(accept_language),
        )
    )


@router.patch("/{itinerary_id}/visits/{visit_id}", response_model=ItineraryOut)
async def update_itinerary_visit(
    itinerary_id: uuid.UUID,
    visit_id: uuid.UUID,
    body: VisitPatch,
    request: Request,
    principal: CurrentPrincipal,
    if_match: IfMatch = None,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    return _tagged(
        await _service(request).update_visit(
            principal.user_id,
            itinerary_id,
            visit_id,
            body,
            if_match=if_match,
            preferences=_languages(accept_language),
        )
    )


@router.delete("/{itinerary_id}/visits/{visit_id}", response_model=ItineraryOut)
async def delete_itinerary_visit(
    itinerary_id: uuid.UUID,
    visit_id: uuid.UUID,
    request: Request,
    principal: CurrentPrincipal,
    if_match: IfMatch = None,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    return _tagged(
        await _service(request).delete_visit(
            principal.user_id,
            itinerary_id,
            visit_id,
            if_match=if_match,
            preferences=_languages(accept_language),
        )
    )
