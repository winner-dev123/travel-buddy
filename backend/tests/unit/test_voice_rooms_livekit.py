"""LiveKit tokens, webhook checks and room-service calls (ADR-0039)."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import time
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import jwt
import pytest

from app.modules.voice_rooms import domain
from app.modules.voice_rooms.livekit import (
    LiveKitConfig,
    LiveKitError,
    LiveKitRooms,
    WebhookRejectedError,
    join_token,
    verify_webhook,
)

CONFIG = LiveKitConfig(url="wss://voice.example.test/", api_key="APIkey", api_secret="s" * 40)
NOW = datetime(2026, 12, 19, 12, 0, tzinfo=UTC)


def _token(*, can_speak: bool) -> dict[str, object]:
    token = join_token(
        CONFIG,
        room="tb-voice-x",
        identity=uuid.UUID(int=7),
        name="Lucas",
        can_speak=can_speak,
        now=NOW,
        ttl=timedelta(minutes=10),
        max_participants=25,
        empty_timeout_s=300,
        departure_timeout_s=20,
    )
    claims: dict[str, object] = jwt.decode(
        token,
        CONFIG.api_secret,
        algorithms=["HS256"],
        issuer="APIkey",
        options={"verify_exp": False, "verify_nbf": False},
    )
    return claims


def test_a_speaker_token_grants_this_room_and_the_microphone_only() -> None:
    claims = _token(can_speak=True)
    assert claims["sub"] == str(uuid.UUID(int=7))
    assert claims["name"] == "Lucas"
    assert claims["nbf"] == int(NOW.timestamp())
    assert claims["exp"] == int(NOW.timestamp()) + 600
    assert claims["video"] == {
        "roomJoin": True,
        "room": "tb-voice-x",
        "canSubscribe": True,
        "canPublish": True,
        "canPublishData": False,
        "canPublishSources": ["microphone"],
    }
    assert claims["roomConfig"] == {
        "name": "tb-voice-x",
        "emptyTimeout": 300,
        "departureTimeout": 20,
        "maxParticipants": 25,
    }


def test_a_listener_token_cannot_publish() -> None:
    video = _token(can_speak=False)["video"]
    assert isinstance(video, dict)
    assert video["canPublish"] is False
    assert "canPublishSources" not in video


def _signed(body: bytes, **overrides: object) -> str:
    claims: dict[str, object] = {
        "iss": "APIkey",
        "exp": int(time.time()) + 60,
        "sha256": base64.b64encode(hashlib.sha256(body).digest()).decode(),
        **overrides,
    }
    return jwt.encode(claims, CONFIG.api_secret, algorithm="HS256")


def test_a_signed_webhook_is_accepted_with_or_without_bearer() -> None:
    body = json.dumps({"event": "room_finished", "room": {"name": "tb-voice-x"}}).encode()
    for header in (_signed(body), f"Bearer {_signed(body)}"):
        event = verify_webhook(CONFIG, body, header, now=NOW)
        assert event["event"] == "room_finished"


@pytest.mark.parametrize(
    "header",
    [
        None,
        "",
        "not-a-jwt",
        jwt.encode({"iss": "APIkey", "exp": int(time.time()) + 60}, "w" * 40, algorithm="HS256"),
    ],
)
def test_unsigned_or_foreign_webhooks_are_rejected(header: str | None) -> None:
    with pytest.raises(WebhookRejectedError):
        verify_webhook(CONFIG, b"{}", header, now=NOW)


def test_webhooks_with_a_wrong_issuer_hash_or_age_are_rejected() -> None:
    body = b'{"event":"room_finished"}'
    for header in (
        _signed(body, iss="APIother"),
        _signed(body, sha256=base64.b64encode(hashlib.sha256(b"other").digest()).decode()),
        _signed(body, sha256="%%%"),
        _signed(body, sha256=None),
        _signed(body, exp=int(time.time()) - 3600),
    ):
        with pytest.raises(WebhookRejectedError):
            verify_webhook(CONFIG, body, header, now=NOW)
    with pytest.raises(WebhookRejectedError):
        verify_webhook(CONFIG, b"[1]", _signed(b"[1]"), now=NOW)  # not an event object


def test_room_service_calls_use_https_and_a_narrow_grant() -> None:
    seen: list[tuple[str, dict[str, object], dict[str, object]]] = []

    def handle(request: httpx.Request) -> httpx.Response:
        token = request.headers["authorization"].removeprefix("Bearer ")
        claims = jwt.decode(token, CONFIG.api_secret, algorithms=["HS256"], issuer="APIkey")
        seen.append((str(request.url), json.loads(request.content), claims["video"]))
        return httpx.Response(404 if "Delete" in str(request.url) else 200, json={})

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            rooms = LiveKitRooms(client, CONFIG)
            await rooms.delete_room("tb-voice-x")  # already gone: fine
            await rooms.remove_participant("tb-voice-x", uuid.UUID(int=7))

    asyncio.run(run())
    base = "https://voice.example.test/twirp/livekit.RoomService/"
    assert seen == [
        (base + "DeleteRoom", {"room": "tb-voice-x"}, {"roomCreate": True}),
        (
            base + "RemoveParticipant",
            {"room": "tb-voice-x", "identity": str(uuid.UUID(int=7))},
            {"roomAdmin": True, "room": "tb-voice-x"},
        ),
    ]


def test_participants_are_the_connected_user_ids() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        claims = jwt.decode(
            request.headers["authorization"].removeprefix("Bearer "),
            CONFIG.api_secret,
            algorithms=["HS256"],
            issuer="APIkey",
        )
        room = json.loads(request.content)["room"]
        assert request.url.path.endswith("/ListParticipants")
        assert claims["video"] == {"roomAdmin": True, "room": room}
        if room == "tb-voice-gone":
            return httpx.Response(404, json={"code": "not_found"})
        return httpx.Response(
            200,
            json={
                "participants": [
                    {
                        "identity": str(uuid.UUID(int=1)),
                        "state": "ACTIVE",
                        "permission": {"can_subscribe": True, "can_publish": True},  # LiveKit
                    },
                    {"identity": str(uuid.UUID(int=2))},  # JOINING: the default, left out
                    {
                        "identity": str(uuid.UUID(int=4)),
                        "state": "ACTIVE",
                        "permission": {"canPublish": True},  # camelCase is read too
                    },
                    {
                        "identity": str(uuid.UUID(int=5)),
                        "state": "ACTIVE",
                        "permission": {"can_publish": False},
                    },
                    {"identity": str(uuid.UUID(int=3)), "state": "DISCONNECTED"},
                    {"identity": "agent-1", "state": "ACTIVE"},  # not one of our tokens
                ]
            },
        )

    async def run() -> tuple[dict[uuid.UUID, bool], dict[uuid.UUID, bool]]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            rooms = LiveKitRooms(client, CONFIG)
            return await rooms.participants("tb-voice-x"), await rooms.participants("tb-voice-gone")

    here, gone = asyncio.run(run())
    # Who may talk.
    assert here == {
        uuid.UUID(int=1): True,
        uuid.UUID(int=2): False,
        uuid.UUID(int=4): True,
        uuid.UUID(int=5): False,
    }
    assert gone == {}  # LiveKit has no such room: nobody is in it


def test_room_service_failures_raise() -> None:
    async def run() -> None:
        transport = httpx.MockTransport(lambda _: httpx.Response(500))
        async with httpx.AsyncClient(transport=transport) as client:
            await LiveKitRooms(client, CONFIG).delete_room("tb-voice-x")

    with pytest.raises(LiveKitError):
        asyncio.run(run())


def test_http_url_follows_the_websocket_scheme() -> None:
    assert CONFIG.http_url == "https://voice.example.test"
    assert LiveKitConfig("ws://127.0.0.1:7880", "k", "s").http_url == "http://127.0.0.1:7880"


def test_livekit_room_names_round_trip() -> None:
    room_id = uuid.uuid4()
    assert domain.room_id_from_livekit(domain.livekit_room(room_id)) == room_id
    assert domain.room_id_from_livekit("someone-elses-room") is None
    assert domain.room_id_from_livekit("tb-voice-not-a-uuid") is None


@pytest.mark.parametrize(
    ("role", "is_creator", "allowed"),
    [
        ("owner", False, True),
        ("admin", False, True),
        ("moderator", False, True),
        ("member", False, False),
        ("member", True, True),
    ],
)
def test_who_may_end_a_room(role: str, is_creator: bool, allowed: bool) -> None:
    assert domain.can_end(role, is_creator=is_creator) is allowed
