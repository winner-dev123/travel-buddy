"""LiveKit (ADR-0039): join tokens for the apps, webhook verification, and the room service.

Tokens and webhooks follow LiveKit's access-token format: an HS256 JWT signed with the project's
API secret, issued by its API key, with the room grants under ``video`` (camelCase) and the room's
settings under ``roomConfig``. Webhook requests carry such a token in ``Authorization`` with the
SHA-256 of the body (base64) in ``sha256``. The room service is LiveKit's Twirp API.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Final

import httpx
import jwt

_TIMEOUT: Final = httpx.Timeout(5.0, connect=3.0)
_LEEWAY_S: Final = 60


@dataclass(frozen=True, slots=True)
class LiveKitConfig:
    url: str  # wss://… what the apps connect to
    api_key: str
    api_secret: str

    @property
    def http_url(self) -> str:
        base = self.url.rstrip("/")
        if base.startswith("wss://"):
            return "https://" + base.removeprefix("wss://")
        if base.startswith("ws://"):
            return "http://" + base.removeprefix("ws://")
        return base


class LiveKitError(Exception):
    pass


class WebhookRejectedError(Exception):
    pass


def _sign(config: LiveKitConfig, claims: dict[str, Any], *, now: datetime, ttl: timedelta) -> str:
    issued = int(now.timestamp())
    body = {
        **claims,
        "iss": config.api_key,
        "nbf": issued,
        "exp": issued + int(ttl.total_seconds()),
    }
    return jwt.encode(body, config.api_secret, algorithm="HS256")


def join_token(
    config: LiveKitConfig,
    *,
    room: str,
    identity: uuid.UUID,
    name: str,
    can_speak: bool,
    now: datetime,
    ttl: timedelta,
    max_participants: int,
    empty_timeout_s: int,
    departure_timeout_s: int,
) -> str:
    """One person's ticket into one room: microphone only (no camera, screen or data)."""
    video: dict[str, Any] = {
        "roomJoin": True,
        "room": room,
        "canSubscribe": True,
        "canPublish": can_speak,
        "canPublishData": False,
    }
    if can_speak:
        video["canPublishSources"] = ["microphone"]
    claims = {
        "sub": str(identity),
        "name": name,
        "video": video,
        "roomConfig": {
            "name": room,
            "emptyTimeout": empty_timeout_s,
            "departureTimeout": departure_timeout_s,
            "maxParticipants": max_participants,
        },
    }
    return _sign(config, claims, now=now, ttl=ttl)


def verify_webhook(
    config: LiveKitConfig, body: bytes, authorization: str | None, *, now: datetime
) -> dict[str, Any]:
    """The event in a webhook request, once its token and body hash check out."""
    if not authorization:
        raise WebhookRejectedError("no Authorization")
    token = authorization.removeprefix("Bearer ").strip()
    try:
        claims = jwt.decode(
            token,
            config.api_secret,
            algorithms=["HS256"],
            issuer=config.api_key,
            leeway=_LEEWAY_S,
            options={"require": ["exp", "iss"]},
        )
    except jwt.PyJWTError as exc:
        raise WebhookRejectedError(type(exc).__name__) from exc
    expected = claims.get("sha256")
    if not isinstance(expected, str):
        raise WebhookRejectedError("no body hash")
    try:
        claimed = base64.b64decode(expected, validate=True)
    except ValueError as exc:
        raise WebhookRejectedError("bad body hash") from exc
    if not hmac.compare_digest(claimed, hashlib.sha256(body).digest()):
        raise WebhookRejectedError("body hash mismatch")
    try:
        event = json.loads(body)
    except ValueError as exc:
        raise WebhookRejectedError("not JSON") from exc
    if not isinstance(event, dict):
        raise WebhookRejectedError("not an event")
    return event


class LiveKitRooms:
    """The parts of LiveKit's room service the API uses: see who is in a room, end a room,
    remove a participant."""

    def __init__(self, client: httpx.AsyncClient, config: LiveKitConfig) -> None:
        self._client = client
        self._config = config

    async def _call(
        self, method: str, body: dict[str, Any], video: dict[str, Any]
    ) -> dict[str, Any] | None:
        """The answer's JSON, or None when LiveKit says the room (or participant) is gone."""
        token = _sign(
            self._config,
            {"video": video},
            now=datetime.now().astimezone(),
            ttl=timedelta(minutes=1),
        )
        try:
            response = await self._client.post(
                f"{self._config.http_url}/twirp/livekit.RoomService/{method}",
                json=body,
                headers={"Authorization": f"Bearer {token}"},
                timeout=_TIMEOUT,
            )
        except httpx.HTTPError as exc:
            raise LiveKitError(type(exc).__name__) from exc
        # Twirp answers 404 when the room (or participant) is already gone: nothing to do.
        if response.status_code == 404:
            return None
        if response.status_code != 200:
            raise LiveKitError(f"HTTP {response.status_code}")
        try:
            answer = response.json()
        except ValueError as exc:
            raise LiveKitError("not JSON") from exc
        return answer if isinstance(answer, dict) else {}

    async def participants(self, room: str) -> dict[uuid.UUID, bool]:
        """Who is connected to the room now (LiveKit identities are user ids), each with whether
        they may talk. A room LiveKit doesn't have, because nobody joined yet or everyone left,
        has nobody in it."""
        answer = await self._call(
            "ListParticipants", {"room": room}, {"roomAdmin": True, "room": room}
        )
        people: dict[uuid.UUID, bool] = {}
        for participant in (answer or {}).get("participants") or []:
            if not isinstance(participant, dict) or participant.get("state") == "DISCONNECTED":
                continue
            try:
                identity = uuid.UUID(str(participant.get("identity") or ""))
            except ValueError:
                continue  # not one of our tokens
            permission = participant.get("permission")
            # LiveKit answers with protobuf field names (can_publish); camelCase is accepted too,
            # and a missing field means false.
            people[identity] = isinstance(permission, dict) and (
                permission.get("can_publish") is True or permission.get("canPublish") is True
            )
        return people

    async def set_can_speak(self, room: str, identity: uuid.UUID, can_speak: bool) -> None:
        """Give someone a seat (the microphone) or take it away; LiveKit unpublishes their
        microphone when it is taken away."""
        await self._call(
            "UpdateParticipant",
            {
                "room": room,
                "identity": str(identity),
                "permission": {
                    "canSubscribe": True,
                    "canPublish": can_speak,
                    "canPublishData": False,
                    "canPublishSources": ["MICROPHONE"] if can_speak else [],
                },
            },
            {"roomAdmin": True, "room": room},
        )

    async def delete_room(self, room: str) -> None:
        await self._call("DeleteRoom", {"room": room}, {"roomCreate": True})

    async def remove_participant(self, room: str, identity: uuid.UUID) -> None:
        await self._call(
            "RemoveParticipant",
            {"room": room, "identity": str(identity)},
            {"roomAdmin": True, "room": room},
        )
