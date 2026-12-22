"""Group voice rooms end to end (ADR-0039): members start and join rooms with LiveKit tokens, who
is in a room comes from LiveKit's signed webhooks, and rooms end when ended, closed or empty."""

from __future__ import annotations

import base64
import hashlib
import json
import time
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.time import FixedClock
from app.main import create_app
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_billing import CRON, _seed_products
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_groups import _group, _join, _premium
from tests.integration.test_identity_flows import _auth
from tests.integration.test_posts import _problem, _tick, _user

pytestmark = pytest.mark.integration

URL = "wss://voice.example.test"
KEY = "APIvoicetest"
SECRET = "v" * 40


class FakeLiveKit:
    """LiveKit's room service (Twirp), recording each call and its grant."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any], dict[str, Any]]] = []
        # Who is connected to each LiveKit room; a room missing here doesn't exist (404).
        self.people: dict[str, list[str]] = {}
        # Who may talk (publish), as LiveKit's permission says.
        self.talking: set[str] = set()
        self.down = False

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert request.url.host == "voice.example.test"
        assert request.url.scheme == "https"
        token = request.headers["authorization"].removeprefix("Bearer ")
        claims = jwt.decode(token, SECRET, algorithms=["HS256"], issuer=KEY)
        method = request.url.path.rsplit("/", 1)[-1]
        body = json.loads(request.content)
        self.calls.append((method, body, claims["video"]))
        if self.down:
            return httpx.Response(503, json={"code": "unavailable"})
        if method == "ListParticipants":
            if body["room"] not in self.people:
                return httpx.Response(404, json={"code": "not_found"})
            return httpx.Response(
                200,
                json={
                    "participants": [
                        {
                            "identity": identity,
                            "state": "ACTIVE",
                            # As LiveKit Cloud answers: protobuf field names.
                            "permission": {
                                "can_subscribe": True,
                                "can_publish": identity in self.talking,
                            },
                        }
                        for identity in self.people[body["room"]]
                    ]
                },
            )
        if method == "UpdateParticipant":
            if body["permission"]["canPublish"]:
                self.talking.add(body["identity"])
            else:
                self.talking.discard(body["identity"])
        return httpx.Response(200, json={})

    def arrive(self, room_id: str, identity: str, *, talking: bool) -> None:
        self.people.setdefault(f"tb-voice-{room_id}", []).append(identity)
        if talking:
            self.talking.add(identity)

    def leave(self, room_id: str, identity: str) -> None:
        self.people[f"tb-voice-{room_id}"].remove(identity)
        self.talking.discard(identity)


@pytest.fixture
def livekit() -> FakeLiveKit:
    return FakeLiveKit()


def _app(catalog: str, livekit: FakeLiveKit, **settings: Any) -> Any:  # noqa: F811
    async def ok() -> bool:
        return True

    _seed_products(catalog)
    clock = FixedClock(datetime.now(tz=UTC).replace(microsecond=0))
    application = create_app(
        make_settings(
            database_url=catalog,
            dev_idp_enabled=True,
            dev_billing_enabled=True,
            cron_secret=SecretStr(CRON),
            access_token_ttl_seconds=3600,  # the tests move the clock on by tens of minutes
            **settings,
        ),
        identity_settings=make_identity_settings(),
        readiness_checks={"db": ok},
        clock=clock,
        http_transport=httpx.MockTransport(livekit.handle),
    )
    return application, clock


@pytest.fixture
def voice(catalog: str, livekit: FakeLiveKit) -> Iterator[LiveApp]:  # noqa: F811
    application, clock = _app(
        catalog,
        livekit,
        livekit_url=URL,
        livekit_api_key=KEY,
        livekit_api_secret=SecretStr(SECRET),
    )
    with TestClient(application, raise_server_exceptions=False) as client:
        yield LiveApp(client=client, clock=clock, db_url=catalog)


def _setup(live: LiveApp) -> tuple[str, str, str, str]:
    """(owner token, member token, member id, group id)."""
    owner, _, _ = _premium(live)
    group = _group(live, owner)
    member, member_id = _join(live, owner, group["id"])
    return owner, member, member_id, group["id"]


def _start(live: LiveApp, token: str, group_id: str, title: str = "Sunset plans") -> Any:
    return live.client.post(
        f"/v1/groups/{group_id}/voice-rooms", headers=_auth(token), json={"title": title}
    )


def _rooms(live: LiveApp, token: str, group_id: str) -> list[dict[str, Any]]:
    response = live.client.get(f"/v1/groups/{group_id}/voice-rooms", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert_matches_contract(response.json(), "VoiceRoomList")
    items: list[dict[str, Any]] = response.json()["items"]
    return items


def _hook(live: LiveApp, event: str, room_id: str, identity: str | None = None) -> Any:
    payload: dict[str, Any] = {
        "event": event,
        "room": {"name": f"tb-voice-{room_id}"},
        "id": str(uuid.uuid4()),
        "createdAt": str(int(time.time())),
    }
    if identity:
        payload["participant"] = {"identity": identity, "name": "x"}
    body = json.dumps(payload).encode()
    digest = base64.b64encode(hashlib.sha256(body).digest()).decode()
    token = jwt.encode(
        {"iss": KEY, "exp": int(time.time()) + 60, "sha256": digest}, SECRET, algorithm="HS256"
    )
    return live.client.post(
        "/v1/voice-rooms/webhooks/livekit",
        content=body,
        headers={"Authorization": token, "Content-Type": "application/webhook+json"},
    )


@pytest.mark.req("VOICE-001", "VOICE-002")
def test_members_start_join_and_end_a_room(voice: LiveApp, livekit: FakeLiveKit) -> None:
    owner, member, member_id, group_id = _setup(voice)
    outsider, _ = _user(voice)
    _problem(_start(voice, outsider, group_id), 404, "not_found")

    created = _start(voice, member, group_id, "  Sunset   plans ")
    assert created.status_code == 201, created.text
    room = created.json()
    assert_matches_contract(room, "VoiceRoom")
    assert room["title"] == "Sunset plans"
    assert room["status"] == "live"
    assert room["created_by"]["id"] == member_id
    assert room["can_end"] is True  # its host
    assert room["participants"] == []

    [listed] = _rooms(voice, owner, group_id)
    assert listed["id"] == room["id"]
    assert listed["can_end"] is True  # the owner may end anyone's room
    _problem(
        voice.client.get(f"/v1/voice-rooms/{room['id']}", headers=_auth(outsider)),
        404,
        "not_found",
    )

    joined = voice.client.post(f"/v1/voice-rooms/{room['id']}/join", headers=_auth(member))
    assert joined.status_code == 200, joined.text
    ticket = joined.json()
    assert_matches_contract(ticket, "VoiceRoomJoin")
    assert joined.headers["cache-control"] == "no-store"
    assert ticket["server_url"] == URL
    assert ticket["can_speak"] is True
    claims = jwt.decode(ticket["token"], SECRET, algorithms=["HS256"], issuer=KEY)
    assert claims["sub"] == member_id
    assert claims["video"] == {
        "roomJoin": True,
        "room": f"tb-voice-{room['id']}",
        "canSubscribe": True,
        "canPublish": True,
        "canPublishData": False,
        "canPublishSources": ["microphone"],
    }
    assert claims["roomConfig"]["maxParticipants"] == 25
    assert claims["exp"] - claims["nbf"] == 600

    # LiveKit tells the API who came in.
    assert _hook(voice, "participant_joined", room["id"], member_id).status_code == 204
    [listed] = _rooms(voice, owner, group_id)
    assert [p["user"]["id"] for p in listed["participants"]] == [member_id]

    other, _ = _join(voice, owner, group_id)
    _problem(
        voice.client.post(f"/v1/voice-rooms/{room['id']}/end", headers=_auth(other)),
        403,
        "forbidden",
    )
    ended = voice.client.post(f"/v1/voice-rooms/{room['id']}/end", headers=_auth(owner))
    assert ended.status_code == 200, ended.text
    assert ended.json()["status"] == "ended"
    assert ended.json()["participants"] == []
    # Everyone is sent out of the LiveKit room.
    assert livekit.calls[-1] == (
        "DeleteRoom",
        {"room": f"tb-voice-{room['id']}"},
        {"roomCreate": True},
    )
    assert _rooms(voice, owner, group_id) == []
    _problem(
        voice.client.post(f"/v1/voice-rooms/{room['id']}/join", headers=_auth(member)),
        409,
        "voice_room_ended",
    )


@pytest.mark.req("VOICE-001", "VOICE-003")
def test_room_limits_and_restricted_members_listen_only(voice: LiveApp) -> None:
    owner, member, member_id, group_id = _setup(voice)
    _problem(
        voice.client.post(
            f"/v1/groups/{group_id}/voice-rooms", headers=_auth(owner), json={"title": "   "}
        ),
        422,
        "validation_failed",
    )
    rooms = [_start(voice, owner, group_id, f"Room {n}").json() for n in range(3)]
    _problem(_start(voice, owner, group_id, "One too many"), 409, "voice_room_limit")

    until = (voice.clock.now() + timedelta(days=1)).isoformat()
    restricted = voice.client.put(
        f"/v1/groups/{group_id}/members/{member_id}/restriction",
        headers=_auth(owner),
        json={"until": until, "reason_code": "spam"},
    )
    assert restricted.status_code == 200, restricted.text
    _problem(_start(voice, member, group_id), 403, "member_restricted")
    ticket = voice.client.post(f"/v1/voice-rooms/{rooms[0]['id']}/join", headers=_auth(member))
    assert ticket.status_code == 200, ticket.text
    assert ticket.json()["can_speak"] is False
    claims = jwt.decode(ticket.json()["token"], SECRET, algorithms=["HS256"], issuer=KEY)
    assert claims["video"]["canPublish"] is False
    assert "canPublishSources" not in claims["video"]


@pytest.mark.req("VOICE-004")
def test_rooms_end_when_empty_or_closed_by_livekit(voice: LiveApp) -> None:
    owner, _, member_id, group_id = _setup(voice)
    nobody = _start(voice, owner, group_id, "Nobody came").json()
    voice.clock.set(voice.clock.now() + timedelta(minutes=11))
    assert _rooms(voice, owner, group_id) == []
    assert (
        voice.client.get(f"/v1/voice-rooms/{nobody['id']}", headers=_auth(owner)).json()["status"]
        == "ended"
    )

    chat = _start(voice, owner, group_id, "Long chat").json()
    _hook(voice, "participant_joined", chat["id"], member_id)
    voice.clock.set(voice.clock.now() + timedelta(minutes=30))
    assert [r["id"] for r in _rooms(voice, owner, group_id)] == [chat["id"]]  # someone's in
    _hook(voice, "participant_left", chat["id"], member_id)
    voice.clock.set(voice.clock.now() + timedelta(minutes=9))
    assert [r["participants"] for r in _rooms(voice, owner, group_id)] == [[]]
    voice.clock.set(voice.clock.now() + timedelta(minutes=2))
    assert _rooms(voice, owner, group_id) == []

    closed = _start(voice, owner, group_id, "Closed by LiveKit").json()
    assert _hook(voice, "room_finished", closed["id"]).status_code == 204
    assert _rooms(voice, owner, group_id) == []


@pytest.mark.req("VOICE-002", "VOICE-004")
def test_without_webhooks_the_list_follows_livekit(voice: LiveApp, livekit: FakeLiveKit) -> None:
    owner, member, member_id, group_id = _setup(voice)
    room = _start(voice, owner, group_id, "Webhooks lost").json()
    name = f"tb-voice-{room['id']}"
    url = f"/v1/voice-rooms/{room['id']}"
    assert voice.client.post(f"{url}/join", headers=_auth(member)).status_code == 200

    # The member is talking, but no webhook says so: the room screen asks LiveKit.
    livekit.people[name] = [member_id]
    shown = voice.client.get(url, headers=_auth(owner))
    assert shown.status_code == 200, shown.text
    assert_matches_contract(shown.json(), "VoiceRoom")
    assert [p["user"]["id"] for p in shown.json()["participants"]] == [member_id]
    assert ("ListParticipants", {"room": name}, {"roomAdmin": True, "room": name}) in livekit.calls
    assert [p["user"]["id"] for p in _rooms(voice, owner, group_id)[0]["participants"]] == [
        member_id
    ]

    # They hang up and the webhook is lost too: the next look drops them.
    livekit.people[name] = []
    assert voice.client.get(url, headers=_auth(owner)).json()["participants"] == []

    # The group's room list checks too (an app killed mid-room), at most once a minute a room.
    livekit.people[name] = [member_id]
    voice.clock.set(voice.clock.now() + timedelta(minutes=2))
    asked = len(livekit.calls)
    [listed] = _rooms(voice, owner, group_id)
    assert [p["user"]["id"] for p in listed["participants"]] == [member_id]
    livekit.people[name] = []
    again = _rooms(voice, owner, group_id)[0]["participants"]  # checked just now
    assert [p["user"]["id"] for p in again] == [member_id]
    assert [call[0] for call in livekit.calls[asked:]] == ["ListParticipants"]
    voice.clock.set(voice.clock.now() + timedelta(minutes=1))
    assert _rooms(voice, owner, group_id)[0]["participants"] == []

    # A room this API thinks is empty isn't ended while LiveKit still has people in it.
    livekit.people[name] = [member_id]
    voice.clock.set(voice.clock.now() + timedelta(minutes=11))
    assert [r["id"] for r in _rooms(voice, owner, group_id)] == [room["id"]]
    del livekit.people[name]  # LiveKit closed it once everyone left
    voice.clock.set(voice.clock.now() + timedelta(minutes=11))
    assert _rooms(voice, owner, group_id)[0]["participants"] == []  # gone as of now
    voice.clock.set(voice.clock.now() + timedelta(minutes=11))
    assert _rooms(voice, owner, group_id) == []

    # Someone LiveKit has who isn't a member is sent out, and LiveKit being down changes nothing.
    other = _start(voice, owner, group_id, "Second").json()
    other_name = f"tb-voice-{other['id']}"
    _, stranger_id = _user(voice)
    livekit.people[other_name] = [stranger_id]
    assert (
        voice.client.get(f"/v1/voice-rooms/{other['id']}", headers=_auth(owner)).json()[
            "participants"
        ]
        == []
    )
    assert livekit.calls[-1] == (
        "RemoveParticipant",
        {"room": other_name, "identity": stranger_id},
        {"roomAdmin": True, "room": other_name},
    )
    _hook(voice, "participant_joined", other["id"], member_id)
    livekit.down = True
    shown = voice.client.get(f"/v1/voice-rooms/{other['id']}", headers=_auth(owner))
    assert [p["user"]["id"] for p in shown.json()["participants"]] == [member_id]


@pytest.mark.req("VOICE-007")
def test_eight_seats_then_a_waiting_queue(voice: LiveApp, livekit: FakeLiveKit) -> None:
    owner, _, _ = _premium(voice)
    group_id = _group(voice, owner, member_capacity=20)["id"]
    members = [_join(voice, owner, group_id) for _ in range(9)]
    room = _start(voice, owner, group_id, "Big night").json()
    assert room["seats"] == 8
    name = f"tb-voice-{room['id']}"

    # The first eight get a seat; the ninth joins the waiting queue, listening.
    for n, (token, user_id) in enumerate(members):
        ticket = voice.client.post(f"/v1/voice-rooms/{room['id']}/join", headers=_auth(token))
        assert ticket.status_code == 200, ticket.text
        assert ticket.json()["can_speak"] is (n < 8)
        claims = jwt.decode(
            ticket.json()["token"], SECRET, algorithms=["HS256"], issuer=KEY, leeway=60
        )
        assert claims["video"]["canPublish"] is (n < 8)
        livekit.arrive(room["id"], user_id, talking=n < 8)
        assert _hook(voice, "participant_joined", room["id"], user_id).status_code == 204
        voice.clock.set(voice.clock.now() + timedelta(seconds=1))  # they come in one by one
    assert not [call for call in livekit.calls if call[0] == "UpdateParticipant"]

    shown = voice.client.get(f"/v1/voice-rooms/{room['id']}", headers=_auth(owner)).json()
    assert_matches_contract(shown, "VoiceRoom")
    ids = [user_id for _, user_id in members]
    assert [p["user"]["id"] for p in shown["participants"]] == ids
    assert [p["seated"] for p in shown["participants"]] == [True] * 8 + [False]

    # A seat frees up: the first in the queue is given the microphone.
    livekit.leave(room["id"], ids[2])
    assert _hook(voice, "participant_left", room["id"], ids[2]).status_code == 204
    assert livekit.calls[-1] == (
        "UpdateParticipant",
        {
            "room": name,
            "identity": ids[8],
            "permission": {
                "canSubscribe": True,
                "canPublish": True,
                "canPublishData": False,
                "canPublishSources": ["MICROPHONE"],
            },
        },
        {"roomAdmin": True, "room": name},
    )
    shown = voice.client.get(f"/v1/voice-rooms/{room['id']}", headers=_auth(owner)).json()
    assert [p["user"]["id"] for p in shown["participants"] if p["seated"]] == [
        i for i in ids if i != ids[2]
    ]

    # Two took the last seat at once: the later one goes back to the queue.
    late, late_id = _join(voice, owner, group_id)
    livekit.leave(room["id"], ids[0])
    _hook(voice, "participant_left", room["id"], ids[0])
    first = voice.client.post(f"/v1/voice-rooms/{room['id']}/join", headers=_auth(late))
    assert first.json()["can_speak"] is True
    livekit.arrive(room["id"], ids[0], talking=True)  # came back with an old ticket
    _hook(voice, "participant_joined", room["id"], ids[0])
    livekit.arrive(room["id"], late_id, talking=True)
    _hook(voice, "participant_joined", room["id"], late_id)
    assert late_id not in livekit.talking
    assert ids[0] in livekit.talking
    shown = voice.client.get(f"/v1/voice-rooms/{room['id']}", headers=_auth(owner)).json()
    assert [p["seated"] for p in shown["participants"]] == [True] * 8 + [False]
    assert shown["participants"][-1]["user"]["id"] == late_id


@pytest.mark.req("VOICE-005")
def test_webhooks_must_be_signed_by_the_project(voice: LiveApp, livekit: FakeLiveKit) -> None:
    owner, _, _, group_id = _setup(voice)
    room = _start(voice, owner, group_id).json()
    body = json.dumps({"event": "room_finished", "room": {"name": f"tb-voice-{room['id']}"}})
    digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
    claims = {"iss": KEY, "exp": int(time.time()) + 60, "sha256": digest}
    url = "/v1/voice-rooms/webhooks/livekit"
    for token in (
        None,
        jwt.encode(claims, "w" * 40, algorithm="HS256"),  # another secret
        jwt.encode({**claims, "iss": "APIother"}, SECRET, algorithm="HS256"),
        jwt.encode({**claims, "sha256": base64.b64encode(b"x" * 32).decode()}, SECRET),
        jwt.encode({**claims, "exp": int(time.time()) - 3600}, SECRET, algorithm="HS256"),
    ):
        headers = {"Authorization": token} if token else {}
        _problem(voice.client.post(url, content=body, headers=headers), 401, "unauthenticated")
    assert [r["id"] for r in _rooms(voice, owner, group_id)] == [room["id"]]

    # Someone who is no longer a member is sent out of the room.
    _, stranger_id = _user(voice)
    assert _hook(voice, "participant_joined", room["id"], stranger_id).status_code == 204
    assert (
        "RemoveParticipant",
        {"room": f"tb-voice-{room['id']}", "identity": stranger_id},
        {"roomAdmin": True, "room": f"tb-voice-{room['id']}"},
    ) in livekit.calls
    assert _rooms(voice, owner, group_id)[0]["participants"] == []


@pytest.mark.req("VOICE-006")
def test_members_are_told_and_leavers_are_taken_out(voice: LiveApp, livekit: FakeLiveKit) -> None:
    owner, member, member_id, group_id = _setup(voice)
    room = _start(voice, owner, group_id, "Dinner plans").json()
    _tick(voice)
    notes = voice.client.get("/v1/notifications", headers=_auth(member)).json()["data"]
    started = [n for n in notes if n["type"] == "voice_room_started"]
    assert len(started) == 1
    assert "Dinner plans" in started[0]["body"]
    mine = voice.client.get("/v1/notifications", headers=_auth(owner)).json()["data"]
    assert all(n["type"] != "voice_room_started" for n in mine)  # not the one who started it

    _hook(voice, "participant_joined", room["id"], member_id)
    removed = voice.client.delete(
        f"/v1/groups/{group_id}/members/{member_id}", headers=_auth(owner)
    )
    assert removed.status_code in (200, 204), removed.text
    _tick(voice)
    assert (
        "RemoveParticipant",
        {"room": f"tb-voice-{room['id']}", "identity": member_id},
        {"roomAdmin": True, "room": f"tb-voice-{room['id']}"},
    ) in livekit.calls
    assert _rooms(voice, owner, group_id)[0]["participants"] == []


def test_without_a_livekit_project_rooms_are_unavailable(
    catalog: str,  # noqa: F811
    livekit: FakeLiveKit,
) -> None:
    application, clock = _app(catalog, livekit)
    with TestClient(application, raise_server_exceptions=False) as client:
        live = LiveApp(client=client, clock=clock, db_url=catalog)
        owner, _, _, group_id = _setup(live)
        _problem(_start(live, owner, group_id), 503, "voice_unavailable")
        assert _rooms(live, owner, group_id) == []


@pytest.mark.req("SAFE-009")
def test_room_records_go_90_days_after_the_room_ended(voice: LiveApp) -> None:
    owner, _, member_id, group_id = _setup(voice)
    rooms = []
    for title in ("Long ago", "Last week"):
        room = _start(voice, owner, group_id, title).json()
        assert _hook(voice, "participant_joined", room["id"], member_id).status_code == 204
        assert _hook(voice, "room_finished", room["id"]).status_code == 204
        rooms.append(uuid.UUID(room["id"]))
    old, recent = rooms
    live = uuid.UUID(_start(voice, owner, group_id, "Right now").json()["id"])
    _hook(voice, "participant_joined", str(live), member_id)
    db_scalar(
        voice.db_url,
        "UPDATE voice_rooms SET created_at = now() - interval '92 days', "
        "ended_at = now() - interval '91 days' WHERE id = :r RETURNING 1",
        r=old,
    )
    db_scalar(
        voice.db_url,
        "UPDATE voice_rooms SET ended_at = now() - interval '89 days' WHERE id = :r RETURNING 1",
        r=recent,
    )

    _tick(voice)  # registers the periodic tasks
    db_scalar(
        voice.db_url,
        "UPDATE periodic_tasks SET next_run_at = now() - interval '1 second' "
        "WHERE name = 'retention.voice_rooms' RETURNING 1",
    )
    _tick(voice)
    _tick(voice)

    def kept(room: uuid.UUID) -> tuple[object, object]:
        return (
            db_scalar(voice.db_url, "SELECT count(*) FROM voice_rooms WHERE id = :r", r=room),
            db_scalar(
                voice.db_url,
                "SELECT count(*) FROM voice_room_participants WHERE room_id = :r",
                r=room,
            ),
        )

    assert kept(old) == (0, 0)
    assert kept(recent) == (1, 1)
    assert kept(live) == (1, 1)
