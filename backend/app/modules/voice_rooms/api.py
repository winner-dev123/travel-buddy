"""``/v1/groups/{id}/voice-rooms``, ``/v1/voice-rooms/{id}/…`` and LiveKit's webhook (ADR-0039)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Request, Response, status

from app.core.feature_flags import Flag, gate
from app.core.ratelimit.http import rate_limited
from app.core.security.authn import get_principal
from app.core.security.principal import Principal
from app.modules.voice_rooms.schemas import (
    CreateVoiceRoomRequest,
    VoiceRoomJoin,
    VoiceRoomList,
    VoiceRoomOut,
)
from app.modules.voice_rooms.service import VoiceRoomService

router = APIRouter(tags=["voice_rooms"], dependencies=gate(Flag.VOICE_ROOMS))
# LiveKit calls the webhook whatever the flag says: rooms already open must still end.
webhook_router = APIRouter(tags=["voice_rooms"])

CurrentPrincipal = Annotated[Principal, Depends(get_principal)]


def _service(request: Request) -> VoiceRoomService:
    service: VoiceRoomService = request.app.state.voice_room_service
    return service


@router.get("/v1/groups/{group_id}/voice-rooms", response_model=VoiceRoomList)
async def list_voice_rooms(
    group_id: uuid.UUID, request: Request, principal: CurrentPrincipal
) -> VoiceRoomList:
    return await _service(request).list_live(principal.user_id, group_id)


@router.post(
    "/v1/groups/{group_id}/voice-rooms",
    status_code=status.HTTP_201_CREATED,
    response_model=VoiceRoomOut,
    openapi_extra=rate_limited("write"),
)
async def create_voice_room(
    group_id: uuid.UUID, body: CreateVoiceRoomRequest, request: Request, principal: CurrentPrincipal
) -> VoiceRoomOut:
    return await _service(request).create(principal.user_id, group_id, body)


@router.get("/v1/voice-rooms/{room_id}", response_model=VoiceRoomOut)
async def get_voice_room(
    room_id: uuid.UUID, request: Request, principal: CurrentPrincipal
) -> VoiceRoomOut:
    return await _service(request).get(principal.user_id, room_id)


@router.post(
    "/v1/voice-rooms/{room_id}/join",
    response_model=VoiceRoomJoin,
    openapi_extra=rate_limited("write"),
)
async def join_voice_room(
    room_id: uuid.UUID, request: Request, response: Response, principal: CurrentPrincipal
) -> VoiceRoomJoin:
    response.headers["Cache-Control"] = "no-store"  # carries a LiveKit token
    return await _service(request).join(principal.user_id, room_id)


@router.post(
    "/v1/voice-rooms/{room_id}/end",
    response_model=VoiceRoomOut,
    openapi_extra=rate_limited("write"),
)
async def end_voice_room(
    room_id: uuid.UUID, request: Request, principal: CurrentPrincipal
) -> VoiceRoomOut:
    return await _service(request).end(principal.user_id, room_id)


@webhook_router.post(
    "/v1/voice-rooms/webhooks/livekit",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=rate_limited("webhook"),
)
async def receive_livekit_webhook(
    request: Request,
    authorization: Annotated[str | None, Header(max_length=4096)] = None,
) -> Response:
    """Verified against the raw body (signed token with its SHA-256) before parsing."""
    await _service(request).webhook(await request.body(), authorization)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
