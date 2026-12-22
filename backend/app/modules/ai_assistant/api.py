"""``/v1/ai``: itinerary generation and generation polling (BL-4.02), the travel assistant's
conversations (AI-006) and learned preferences (AI-010)."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from fastapi.responses import JSONResponse

from app.core.feature_flags import Flag, gate, require_any_flag
from app.core.i18n import negotiate_ui_locale, parse_accept_language
from app.core.ratelimit.http import rate_limited
from app.core.security.authn import get_principal
from app.core.security.principal import Principal
from app.modules.ai_assistant.schemas import (
    AIGenerationOut,
    AIPreferencesOut,
    AssistantConversationListOut,
    AssistantConversationOut,
    AssistantTurnOut,
    CreateAssistantConversationRequest,
    GenerateItineraryRequest,
    ReplanTripRequest,
    SendAssistantMessageRequest,
    TranslationOut,
    UpdateAIPreferencesRequest,
)
from app.modules.ai_assistant.service import AIService

router = APIRouter(prefix="/v1/ai", tags=["ai"])

CurrentPrincipal = Annotated[Principal, Depends(get_principal)]


def _service(request: Request) -> AIService:
    service: AIService = request.app.state.ai_service
    return service


def _locale(accept_language: str | None) -> str:
    tags = parse_accept_language(accept_language)
    return negotiate_ui_locale(tags[0] if tags else None)


AcceptLanguage = Annotated[str | None, Header(alias="Accept-Language")]


@router.post(
    "/itineraries/generate",
    dependencies=gate(Flag.AI_ITINERARIES),
    status_code=status.HTTP_202_ACCEPTED,
    response_model=AIGenerationOut,
    openapi_extra=rate_limited("ai"),
)
async def generate_itinerary(
    body: GenerateItineraryRequest,
    request: Request,
    principal: CurrentPrincipal,
    idempotency_key: Annotated[uuid.UUID, Header(alias="Idempotency-Key")],
    accept_language: Annotated[str | None, Header(alias="Accept-Language")] = None,
) -> JSONResponse:
    tags = parse_accept_language(accept_language)
    locale = negotiate_ui_locale(tags[0] if tags else None)
    generation = await _service(request).generate_itinerary(
        principal, body, idempotency_key=idempotency_key, locale=locale
    )
    return JSONResponse(
        generation.model_dump(mode="json"),
        status_code=status.HTTP_202_ACCEPTED,
        headers={"Location": f"/v1/ai/generations/{generation.id}"},
    )


@router.post(
    "/trips/{trip_id}/replan",
    dependencies=gate(Flag.AI_REPLANNING),
    status_code=status.HTTP_202_ACCEPTED,
    response_model=AIGenerationOut,
    openapi_extra=rate_limited("ai"),
)
async def replan_trip(
    trip_id: uuid.UUID,
    body: ReplanTripRequest,
    request: Request,
    principal: CurrentPrincipal,
    idempotency_key: Annotated[uuid.UUID, Header(alias="Idempotency-Key")],
    accept_language: Annotated[str | None, Header(alias="Accept-Language")] = None,
) -> JSONResponse:
    tags = parse_accept_language(accept_language)
    generation = await _service(request).replan_trip(
        principal,
        trip_id,
        body,
        idempotency_key=idempotency_key,
        locale=negotiate_ui_locale(tags[0] if tags else None),
    )
    return JSONResponse(
        generation.model_dump(mode="json"),
        status_code=status.HTTP_202_ACCEPTED,
        headers={"Location": f"/v1/ai/generations/{generation.id}"},
    )


@router.get(
    "/generations/{generation_id}",
    dependencies=[Depends(require_any_flag(Flag.AI_ITINERARIES, Flag.AI_REPLANNING))],
    response_model=AIGenerationOut,
)
async def get_generation(
    generation_id: uuid.UUID, request: Request, principal: CurrentPrincipal
) -> AIGenerationOut:
    return await _service(request).get(principal.user_id, generation_id)


# ─────────────────────────────── assistant chat (AI-006) ───────────────────────────────

ASSISTANT = "/assistant/conversations"


@router.get(
    ASSISTANT, dependencies=gate(Flag.AI_ASSISTANT), response_model=AssistantConversationListOut
)
async def list_assistant_conversations(
    request: Request, principal: CurrentPrincipal, accept_language: AcceptLanguage = None
) -> AssistantConversationListOut:
    return await _service(request).list_conversations(
        principal.user_id, locale=_locale(accept_language)
    )


@router.post(
    ASSISTANT,
    dependencies=gate(Flag.AI_ASSISTANT),
    status_code=status.HTTP_201_CREATED,
    response_model=AssistantConversationOut,
)
async def create_assistant_conversation(
    body: CreateAssistantConversationRequest,
    request: Request,
    principal: CurrentPrincipal,
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    conversation = await _service(request).create_conversation(
        principal, body, locale=_locale(accept_language)
    )
    return JSONResponse(
        conversation.model_dump(mode="json"),
        status_code=status.HTTP_201_CREATED,
        headers={"Location": f"/v1/ai{ASSISTANT}/{conversation.id}"},
    )


@router.get(
    ASSISTANT + "/{conversation_id}",
    dependencies=gate(Flag.AI_ASSISTANT),
    response_model=AssistantConversationOut,
)
async def get_assistant_conversation(
    conversation_id: uuid.UUID,
    request: Request,
    principal: CurrentPrincipal,
    accept_language: AcceptLanguage = None,
) -> AssistantConversationOut:
    return await _service(request).get_conversation(
        principal.user_id, conversation_id, locale=_locale(accept_language)
    )


@router.delete(
    ASSISTANT + "/{conversation_id}",
    dependencies=gate(Flag.AI_ASSISTANT),
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_assistant_conversation(
    conversation_id: uuid.UUID, request: Request, principal: CurrentPrincipal
) -> Response:
    await _service(request).delete_conversation(principal.user_id, conversation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    ASSISTANT + "/{conversation_id}/messages",
    dependencies=gate(Flag.AI_ASSISTANT),
    status_code=status.HTTP_202_ACCEPTED,
    response_model=AssistantTurnOut,
    openapi_extra=rate_limited("ai", bucket="ai_chat"),
)
async def send_assistant_message(
    conversation_id: uuid.UUID,
    body: SendAssistantMessageRequest,
    request: Request,
    principal: CurrentPrincipal,
    idempotency_key: Annotated[uuid.UUID, Header(alias="Idempotency-Key")],
    accept_language: AcceptLanguage = None,
) -> JSONResponse:
    turn = await _service(request).send_message(
        principal,
        conversation_id,
        body,
        idempotency_key=idempotency_key,
        locale=_locale(accept_language),
    )
    return JSONResponse(
        turn.model_dump(mode="json"),
        status_code=status.HTTP_202_ACCEPTED,
        headers={"Location": f"/v1/ai{ASSISTANT}/{conversation_id}"},
    )


# ─────────────────────────────── learned preferences (AI-010) ───────────────────────────────

_PREFERENCES_FLAGS = [Depends(require_any_flag(Flag.AI_ASSISTANT, Flag.AI_ITINERARIES))]


@router.get("/preferences", dependencies=_PREFERENCES_FLAGS, response_model=AIPreferencesOut)
async def get_ai_preferences(request: Request, principal: CurrentPrincipal) -> AIPreferencesOut:
    return await _service(request).preferences(principal.user_id)


@router.put("/preferences", dependencies=_PREFERENCES_FLAGS, response_model=AIPreferencesOut)
async def update_ai_preferences(
    body: UpdateAIPreferencesRequest, request: Request, principal: CurrentPrincipal
) -> AIPreferencesOut:
    return await _service(request).set_learning(principal.user_id, body.learning_enabled)


@router.post("/preferences/reset", dependencies=_PREFERENCES_FLAGS, response_model=AIPreferencesOut)
async def reset_ai_preferences(request: Request, principal: CurrentPrincipal) -> AIPreferencesOut:
    return await _service(request).reset_preferences(principal.user_id)


# Machine translation of a post (POST-010). Lives here because it calls the AI provider; the
# social module owns the post itself.
posts_router = APIRouter(prefix="/v1/posts", tags=["posts"])


@posts_router.get(
    "/{post_id}/translation",
    dependencies=gate(Flag.POST_TRANSLATION),
    response_model=TranslationOut,
    openapi_extra=rate_limited("ai"),
)
async def translate_post(
    post_id: uuid.UUID,
    request: Request,
    principal: CurrentPrincipal,
    target: Annotated[str, Query(max_length=35, pattern=r"^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$")],
) -> TranslationOut:
    return await _service(request).translate_post(principal.user_id, post_id, target)
