"""Travel assistant conversations and preference learning end to end (AI-004, AI-006, AI-007,
AI-008, AI-009, AI-010). Runs on the deterministic fake provider the test environment selects;
the real model is never called."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.modules.ai_assistant import chat
from app.modules.ai_assistant import service as ai_service
from app.modules.ai_assistant.provider import FakeAIProvider, ProviderError
from app.modules.guides.seeding import DEFAULT_FILE, read_document
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_guides import _load, _premium_guide
from tests.integration.test_identity_flows import _auth
from tests.integration.test_places import (  # noqa: F401 - autouse catalog cleanup
    _document,
    _fresh_catalog,
    _ingest,
    _place_id,
)
from tests.integration.test_posts import _destination, _problem, _tick, _user, app  # noqa: F401

pytestmark = pytest.mark.integration

CONVERSATIONS = "/v1/ai/assistant/conversations"


@pytest.fixture(autouse=True)
def _fresh_ai(app: LiveApp) -> Iterator[None]:  # noqa: F811
    """Breaker rows and telemetry must not leak between tests (shared database)."""
    clear = (
        "WITH c AS (DELETE FROM ai_conversations RETURNING 1), "
        "g AS (DELETE FROM ai_generations RETURNING 1) "
        "SELECT (SELECT count(*) FROM c) + count(*) FROM g"
    )
    db_scalar(app.db_url, clear)
    _fake(app)._script.clear()  # nothing queued from an earlier test
    yield
    db_scalar(app.db_url, clear)


def _fake(live: LiveApp) -> FakeAIProvider:
    provider = live.client.app.state.ai_provider  # type: ignore[attr-defined]
    assert isinstance(provider, FakeAIProvider)
    return provider


def _start(live: LiveApp, token: str, destination: str | None = None) -> dict[str, Any]:
    response = live.client.post(
        CONVERSATIONS,
        headers={**_auth(token), "Accept-Language": "pt-BR"},
        json={"destination_id": destination},
    )
    assert response.status_code == 201, response.text
    assert_matches_contract(response.json(), "AssistantConversation")
    assert response.headers["location"] == f"{CONVERSATIONS}/{response.json()['id']}"
    body: dict[str, Any] = response.json()
    return body


def _send(
    live: LiveApp, token: str, conversation_id: str, text: str, key: str | None = None
) -> Any:
    return live.client.post(
        f"{CONVERSATIONS}/{conversation_id}/messages",
        headers={
            **_auth(token),
            "Idempotency-Key": key or str(uuid.uuid4()),
            "Accept-Language": "pt-BR",
        },
        json={"text": text},
    )


def _get(live: LiveApp, token: str, conversation_id: str) -> dict[str, Any]:
    response = live.client.get(
        f"{CONVERSATIONS}/{conversation_id}", headers={**_auth(token), "Accept-Language": "pt-BR"}
    )
    assert response.status_code == 200, response.text
    assert_matches_contract(response.json(), "AssistantConversation")
    body: dict[str, Any] = response.json()
    return body


def _generation(live: LiveApp, column: str, user_id: str) -> object:
    return db_scalar(
        live.db_url,
        f"SELECT {column} FROM ai_generations WHERE user_id = :u "  # noqa: S608 - fixed names
        "AND feature = 'assistant_chat' ORDER BY created_at DESC, id DESC LIMIT 1",
        u=uuid.UUID(user_id),
    )


def _insert_chats(live: LiveApp, user_id: str, count: int, status: str = "succeeded") -> None:
    for _ in range(count):
        db_scalar(
            live.db_url,
            "INSERT INTO ai_generations (id, user_id, feature, provider, model, prompt_version,"
            " status, created_at, completed_at) VALUES (:id, :u, 'assistant_chat', 'fake',"
            " 'fake', 'assistant.v1', :s, :t, :t) RETURNING 1",
            id=uuid.uuid4(),
            u=uuid.UUID(user_id),
            s=status,
            t=live.clock.now(),
        )


@pytest.mark.req("AI-004", "AI-006", "AI-007", "AI-008", "AI-009")
def test_ask_poll_and_get_a_grounded_localized_reply(app: LiveApp) -> None:  # noqa: F811
    _ingest(app, _document())
    token, user_id = _user(app)
    lisbon = _destination(app, "portugal/lisbon")
    conversation = _start(app, token, lisbon)
    assert conversation["destination"]["path"] == "portugal/lisbon"
    assert conversation["messages"] == []
    assert conversation["title"] is None
    assert conversation["disclaimer"].startswith("As sugestões da IA")
    assert conversation["quota"] == {
        "limit": 10,
        "used": 0,
        "resets_at": conversation["quota"]["resets_at"],
    }

    key = str(uuid.uuid4())
    sent = _send(app, token, conversation["id"], "Onde ver o pôr do sol?​", key)
    assert sent.status_code == 202, sent.text
    assert_matches_contract(sent.json(), "AssistantTurn")
    assert sent.headers["location"] == f"{CONVERSATIONS}/{conversation['id']}"
    turn = sent.json()
    assert turn["message"]["text"] == "Onde ver o pôr do sol?"  # hidden characters dropped
    assert turn["reply"]["status"] == "pending"
    assert turn["quota"]["used"] == 1
    assert _send(app, token, conversation["id"], "Onde ver o pôr do sol?​", key).json() == (
        turn
    )  # idempotent retry
    _problem(_send(app, token, conversation["id"], "And dinner?"), 409, "conflict")  # one at a time
    assert _get(app, token, conversation["id"])["messages"][1]["status"] == "pending"

    _tick(app)  # relay the request event, run the reply
    done = _get(app, token, conversation["id"])
    assert done["title"] == "Onde ver o pôr do sol?"
    question, reply = done["messages"]
    assert (question["role"], reply["role"]) == ("user", "assistant")
    assert reply["status"] == "succeeded"
    assert reply["text"].startswith("[pt-BR] Ideas for Lisboa")  # the traveller's language
    assert reply["error"] is None
    assert reply["suggestions"] == ["What else is nearby?"]
    names = {place["name"] for place in reply["places"]}
    assert len(names) == 2  # joined from the catalog, localized
    assert names <= {
        "Torre de Belém",
        "Museu Calouste Gulbenkian",
        "Time Out Market",
        "Cabo da Roca",
    }

    prompt = _fake(app).calls[-1]
    assert prompt.system == chat.SYSTEM_PROMPT
    payload = json.loads(prompt.user)
    assert payload["message"] == "Onde ver o pôr do sol?"
    assert payload["locale"] == "pt-BR"
    assert payload["traveller_preferences"] is None  # no consent: nothing learned or sent
    assert _place_id(app, "belem-tower") in {p["id"] for p in payload["catalog_places"]}
    assert user_id not in prompt.user

    # Telemetry without the conversation (AI-008, AI-009).
    assert _generation(app, "status", user_id) == "succeeded"
    assert _generation(app, "params", user_id) is None
    assert _generation(app, "prompt_version", user_id) == chat.PROMPT_VERSION
    assert int(str(_generation(app, "cost_micros", user_id))) > 0

    # The next message carries the earlier turns (bounded history).
    assert _send(app, token, conversation["id"], "E para jantar?").status_code == 202
    _tick(app)
    history = json.loads(_fake(app).calls[-1].user)["conversation"]
    assert [turn["from"] for turn in history] == ["traveller", "assistant"]
    assert history[0]["text"] == "Onde ver o pôr do sol?"
    assert len(_get(app, token, conversation["id"])["messages"]) == 4

    listed = app.client.get(CONVERSATIONS, headers=_auth(token))
    assert listed.status_code == 200, listed.text
    assert_matches_contract(listed.json(), "AssistantConversationList")
    assert [c["id"] for c in listed.json()["data"]] == [conversation["id"]]
    entitlements = app.client.get("/v1/billing/entitlements", headers=_auth(token)).json()
    assert_matches_contract(entitlements, "Entitlements")
    assert entitlements["quotas"]["ai.assistant_messages"]["used"] == 2

    stranger, _ = _user(app)
    _problem(
        app.client.get(f"{CONVERSATIONS}/{conversation['id']}", headers=_auth(stranger)),
        404,
        "not_found",
    )
    _problem(_send(app, stranger, conversation["id"], "Hi"), 404, "not_found")


@pytest.mark.req("AI-006", "AI-008")
def test_conversation_without_destination_and_validation(app: LiveApp) -> None:  # noqa: F811
    token, _ = _user(app)
    conversation = _start(app, token)
    assert conversation["destination"] is None
    _problem(_send(app, token, conversation["id"], "   "), 422, "validation_failed")
    _problem(_send(app, token, conversation["id"], "x" * 2001), 422, "validation_failed")
    bad = app.client.post(
        CONVERSATIONS, headers=_auth(token), json={"destination_id": str(uuid.uuid4())}
    )
    _problem(bad, 422, "validation_failed")
    assert _send(app, token, conversation["id"], "Ideas for a rainy day?").status_code == 202
    _tick(app)
    reply = _get(app, token, conversation["id"])["messages"][1]
    assert reply["status"] == "succeeded"
    assert reply["places"] == []
    payload = json.loads(_fake(app).calls[-1].user)
    assert payload["destination"] is None
    assert payload["catalog_places"] == []


def _reply(text: str) -> dict[str, Any]:
    return {"reply": text, "place_ids": [], "guide_ids": [], "suggestions": []}


@pytest.fixture
def _no_guides(app: LiveApp) -> Iterator[None]:  # noqa: F811
    clear = "WITH g AS (DELETE FROM destination_guides RETURNING 1) SELECT count(*) FROM g"
    db_scalar(app.db_url, clear)
    yield
    db_scalar(app.db_url, clear)


@pytest.mark.req("AI-006", "AI-008", "GUIDE-004")
@pytest.mark.usefixtures("_no_guides")
def test_replies_cite_destination_guides_as_data(app: LiveApp) -> None:  # noqa: F811
    _load(app, read_document(DEFAULT_FILE))  # Lisbon essentials, en + pt-BR, free
    _load(app, _premium_guide("premium"))  # Lisbon premium (en), locked for this traveller
    token, _ = _user(app)
    conversation = _start(app, token, _destination(app, "portugal/lisbon"))
    assert _send(app, token, conversation["id"], "Como circular?").status_code == 202
    _tick(app)

    guides = json.loads(_fake(app).calls[-1].user)["destination_guides"]
    free, premium = guides  # free first, each guide once in the reader's best locale
    assert free["title"] == "Lisboa essencial"
    assert free["locked"] is False
    assert "Como circular" in [section["heading"] for section in free["sections"]]
    assert all(len(section["text"]) <= chat.GUIDE_SECTION_CHARS for section in free["sections"])
    assert premium["title"] == "Lisbon premium"
    assert premium["locked"] is True
    assert premium["sections"] == []  # paid text never reaches the model

    reply = _get(app, token, conversation["id"])["messages"][1]
    [cited] = reply["guides"]  # the fake cites the first guide it was given
    assert cited["id"] == free["id"]
    assert (cited["title"], cited["tier"], cited["entitled"]) == ("Lisboa essencial", "free", True)
    assert app.client.get(f"/v1/guides/{cited['id']}").status_code == 200  # the chip opens it

    # A republished guide resolves to its live version; one no longer served drops out.
    updated = read_document(DEFAULT_FILE)
    for item in updated["guides"]:
        item["version"] = 2
        item["title"] = item["title"] + " (2027)"
    _load(app, updated)
    [current] = _get(app, token, conversation["id"])["messages"][1]["guides"]
    assert current["title"] == "Lisboa essencial (2027)"
    assert current["version"] == 2
    db_scalar(
        app.db_url,
        "UPDATE destination_guides SET rights_expire_at = now() - interval '1 day' "
        "WHERE version = 2 RETURNING 1",
    )
    assert _get(app, token, conversation["id"])["messages"][1]["guides"] == []

    invented = json.dumps(
        {
            "reply": "Read the guide.",
            "place_ids": [],
            "guide_ids": [str(uuid.uuid4())],
            "suggestions": [],
        }
    )
    _fake(app).script(invented, invented)
    _send(app, token, conversation["id"], "Algum guia?")
    _tick(app)
    assert _get(app, token, conversation["id"])["messages"][3]["status"] == "failed"
    assert "destination_guides" in (_fake(app).calls[-1].feedback or "")


@pytest.mark.req("AI-009", "AI-006")
def test_daily_quota_and_breaker(app: LiveApp) -> None:  # noqa: F811
    token, user_id = _user(app)
    conversation = _start(app, token)
    _insert_chats(app, user_id, 9)
    _insert_chats(app, user_id, 3, status="validation_failed")  # failed replies are free
    assert _send(app, token, conversation["id"], "One more?").status_code == 202
    _tick(app)
    denied = _problem(_send(app, token, conversation["id"], "And another?"), 409, "quota_exceeded")
    assert denied["feature_key"] == "ai.assistant_messages"
    assert (
        db_scalar(
            app.db_url,
            "SELECT count(*) FROM ai_generations WHERE user_id = :u AND status = 'quota_exceeded'",
            u=uuid.UUID(user_id),
        )
        == 1
    )
    db_scalar(  # the next day: yesterday's questions no longer count
        app.db_url,
        "UPDATE ai_generations SET created_at = created_at - interval '1 day' WHERE user_id = :u "
        "RETURNING 1",
        u=uuid.UUID(user_id),
    )
    assert _send(app, token, conversation["id"], "A new day?").status_code == 202


@pytest.mark.req("AI-009", "NFR-015")
def test_breaker_refuses_new_questions_and_closes_accepted_ones(app: LiveApp) -> None:  # noqa: F811
    token, _ = _user(app)
    conversation = _start(app, token)
    assert _send(app, token, conversation["id"], "Accepted before?").status_code == 202
    for _ in range(5):  # five provider failures in a row, within the cooldown
        db_scalar(
            app.db_url,
            "INSERT INTO ai_generations (id, feature, provider, model, prompt_version, status,"
            " created_at, completed_at) VALUES (:id, 'itinerary_generate', 'fake', 'fake',"
            " 'itinerary.v2', 'provider_error', :t, :t) RETURNING 1",
            id=uuid.uuid4(),
            t=app.clock.now(),
        )
    other, _ = _user(app)
    talk = _start(app, other)
    _problem(_send(app, other, talk["id"], "Hello?"), 503, "ai_unavailable")
    assert _get(app, other, talk["id"])["messages"] == []  # nothing stored
    _tick(app)  # work accepted before the breaker opened is closed, not sent
    reply = _get(app, token, conversation["id"])["messages"][1]
    assert reply["status"] == "failed"
    assert reply["error"]["code"] == "ai_unavailable"


@pytest.mark.req("AI-004", "AI-006")
def test_ungrounded_answers_are_repaired_once_then_fail_typed(app: LiveApp) -> None:  # noqa: F811
    _ingest(app, _document())
    token, user_id = _user(app)
    conversation = _start(app, token, _destination(app, "portugal/lisbon"))
    priced = json.dumps(_reply("Entry is €12, opens at 10:00."))
    good = json.dumps(_reply("Check prices on the official site."))
    _fake(app).script(priced, good)
    _send(app, token, conversation["id"], "How much is the tower?")
    _tick(app)
    reply = _get(app, token, conversation["id"])["messages"][1]
    assert reply["status"] == "succeeded"
    assert reply["text"] == "Check prices on the official site."
    assert _generation(app, "attempts", user_id) == 2
    assert "states a price" in (_fake(app).calls[-1].feedback or "")
    assert "€12" not in (_fake(app).calls[-1].feedback or "")

    invented = json.dumps(
        {
            "reply": "Go there.",
            "place_ids": [str(uuid.uuid4())],
            "guide_ids": [],
            "suggestions": [],
        }
    )
    _fake(app).script(priced, invented)
    _send(app, token, conversation["id"], "And the museum?")
    _tick(app)
    failed = _get(app, token, conversation["id"])["messages"][3]
    assert failed["status"] == "failed"
    assert failed["text"] is None
    assert failed["error"]["code"] == "ai_output_invalid"
    assert _generation(app, "status", user_id) == "validation_failed"

    _fake(app).script("refuse")
    _send(app, token, conversation["id"], "Something odd")
    _tick(app)
    refused = _get(app, token, conversation["id"])["messages"][5]
    assert refused["error"]["code"] == "ai_output_invalid"
    assert _generation(app, "status", user_id) == "refused"

    _fake(app).script(ProviderError("down", retryable=True), ProviderError("down", retryable=True))
    _send(app, token, conversation["id"], "Hello?")
    _tick(app)
    down = _get(app, token, conversation["id"])["messages"][7]
    assert down["error"]["code"] == "ai_unavailable"
    used = _get(app, token, conversation["id"])["quota"]["used"]
    assert used == 1  # only the answered question counts


@pytest.mark.req("AI-006", "AI-008")
def test_delete_stale_retention_export_and_account_deletion(app: LiveApp) -> None:  # noqa: F811
    token, user_id = _user(app)
    conversation = _start(app, token)
    _send(app, token, conversation["id"], "Plan a weekend?")
    db_scalar(  # the job never ran, and the reply has been pending for six minutes
        app.db_url,
        "UPDATE ai_conversation_messages SET created_at = created_at - interval '6 minutes' "
        "WHERE status = 'pending' RETURNING 1",
    )
    stale = _get(app, token, conversation["id"])["messages"][1]
    assert stale["status"] == "failed"
    assert stale["error"]["code"] == "ai_unavailable"
    _tick(app)  # the late job leaves the closed reply alone
    assert _get(app, token, conversation["id"])["messages"][1]["status"] == "failed"

    exported = asyncio.run(_export(app, user_id))
    assert [c["id"] for c in exported["ai_assistant_conversations"]] == [conversation["id"]]
    assert sorted(m["role"] for m in exported["ai_assistant_messages"]) == ["assistant", "user"]
    assert "Plan a weekend?" in [m["body"] for m in exported["ai_assistant_messages"]]
    assert exported["ai_learned_preferences"] == []

    removed = app.client.delete(f"{CONVERSATIONS}/{conversation['id']}", headers=_auth(token))
    assert removed.status_code == 204
    assert app.client.delete(f"{CONVERSATIONS}/{conversation['id']}", headers=_auth(token))
    _problem(
        app.client.get(f"{CONVERSATIONS}/{conversation['id']}", headers=_auth(token)),
        404,
        "not_found",
    )
    assert db_scalar(app.db_url, "SELECT count(*) FROM ai_conversation_messages") == 0
    assert _generation(app, "status", user_id) == "provider_error"  # telemetry stays, no text

    old = _start(app, token)
    recent = _start(app, token)
    db_scalar(
        app.db_url,
        "UPDATE ai_conversations SET updated_at = now() - interval '91 days' WHERE id = :i "
        "RETURNING 1",
        i=uuid.UUID(old["id"]),
    )
    assert asyncio.run(_purge(app)) >= 1
    ids = {c["id"] for c in app.client.get(CONVERSATIONS, headers=_auth(token)).json()["data"]}
    assert ids == {recent["id"]}

    db_scalar(app.db_url, "DELETE FROM users WHERE id = :u RETURNING 1", u=uuid.UUID(user_id))
    assert db_scalar(app.db_url, "SELECT count(*) FROM ai_conversations") == 0


async def _export(live: LiveApp, user_id: str) -> dict[str, list[dict[str, object]]]:
    engine = create_async_engine(live.db_url)
    try:
        async with async_sessionmaker(engine)() as session:
            return await ai_service.export_user_data(session, uuid.UUID(user_id))
    finally:
        await engine.dispose()


async def _purge(live: LiveApp) -> int:
    engine = create_async_engine(live.db_url)
    try:
        async with async_sessionmaker(engine)() as session, session.begin():
            return await ai_service.purge_expired(session)
    finally:
        await engine.dispose()


# ─────────────────────────────── preference learning (AI-010) ───────────────────────────────


@pytest.mark.req("AI-010", "AI-008")
def test_learn_from_explicit_signals_bias_and_reset(app: LiveApp) -> None:  # noqa: F811
    _ingest(app, _document())
    token, user_id = _user(app)
    headers = _auth(token)
    app.client.patch("/v1/users/me", headers=headers, json={"interests": ["Street food"]})
    tower, market = _place_id(app, "belem-tower"), _place_id(app, "time-out-market")
    for place in (tower, market):
        saved = app.client.put(f"/v1/users/me/saved-places/{place}", headers=headers)
        assert saved.status_code == 200, saved.text
    app.client.put(
        f"/v1/users/me/saved-places/{tower}", headers=headers, json={"collection": "sunsets"}
    )

    off = app.client.get("/v1/ai/preferences", headers=headers)
    assert off.status_code == 200, off.text
    assert_matches_contract(off.json(), "AIPreferences")
    assert off.json() == {"learning_enabled": False, "reset_at": None, "items": []}

    on = app.client.put("/v1/ai/preferences", headers=headers, json={"learning_enabled": True})
    assert on.status_code == 200, on.text
    assert_matches_contract(on.json(), "AIPreferences")
    items = on.json()["items"]
    likes = [i for i in items if i["kind"] == "likes_category"]
    assert {i["value"] for i in likes} == {"attraction", "market"}
    tower_like = next(i for i in likes if i["value"] == "attraction")
    assert tower_like["signals"]["saved_places"] == 1  # one place saved twice counts once
    assert {"kind": "interest", "value": "Street food", "source": "profile"}.items() <= next(
        i for i in items if i["kind"] == "interest"
    ).items()
    assert (
        db_scalar(
            app.db_url,
            "SELECT source FROM consent_records WHERE user_id = :u AND "
            "consent_type = 'ai_personalization' ORDER BY recorded_at DESC LIMIT 1",
            u=uuid.UUID(user_id),
        )
        == "settings"
    )

    # The assistant's context and the itinerary candidates use them.
    conversation = _start(app, token, _destination(app, "portugal/lisbon"))
    _send(app, token, conversation["id"], "What should I see?")
    _tick(app)
    payload = json.loads(_fake(app).calls[-1].user)
    assert set(payload["traveller_preferences"]["likes"]) == {"attraction", "market"}
    assert payload["traveller_preferences"]["interests"] == ["Street food"]
    assert payload["catalog_places"][-1]["category"] == "museum"  # not liked: last

    generated = app.client.post(
        "/v1/ai/itineraries/generate",
        headers={**headers, "Idempotency-Key": str(uuid.uuid4())},
        json={
            "destination_id": _destination(app, "portugal/lisbon"),
            "start_date": "2026-12-04",
            "end_date": "2026-12-04",
        },
    )
    assert generated.status_code == 202, generated.text
    _tick(app)
    itinerary = json.loads(_fake(app).calls[-1].user)
    assert set(itinerary["learned_preferences"]["likes"]) == {"attraction", "market"}
    assert itinerary["candidates"][-1]["category"] == "museum"
    assert user_id not in _fake(app).calls[-1].user

    exported = asyncio.run(_export(app, user_id))
    assert {p["value"] for p in exported["ai_learned_preferences"]} >= {"attraction", "market"}

    reset = app.client.post("/v1/ai/preferences/reset", headers=headers)
    assert reset.status_code == 200, reset.text
    assert_matches_contract(reset.json(), "AIPreferences")
    assert reset.json()["reset_at"] is not None
    assert [i["kind"] for i in reset.json()["items"]] == ["interest"]  # the profile stays
    app.clock.set(app.clock.now() + timedelta(seconds=5))
    app.client.put(f"/v1/users/me/saved-places/{market}", headers=headers, json={"collection": "x"})
    # The same place saved before the reset still counts from its first save: forgotten.
    assert [
        i["kind"] for i in app.client.get("/v1/ai/preferences", headers=headers).json()["items"]
    ] == ["interest"]

    turned_off = app.client.put(
        "/v1/ai/preferences", headers=headers, json={"learning_enabled": False}
    )
    assert turned_off.json()["learning_enabled"] is False
    assert turned_off.json()["items"] == []
    _send(app, token, conversation["id"], "And now?")
    _tick(app)
    assert json.loads(_fake(app).calls[-1].user)["traveller_preferences"] is None
    _problem(
        app.client.put("/v1/ai/preferences", headers=headers, json={"learning_enabled": "yes"}),
        422,
        "validation_failed",
    )
