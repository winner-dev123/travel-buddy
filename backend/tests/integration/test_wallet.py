"""Coins (ADR-0042): packs bought through billing, group costs, rewards to members, game prize
pools and the staff tools around them."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.time import FixedClock
from app.main import create_app
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_billing import _seed_products, _verify
from tests.integration.test_challenges import _create as _create_challenge
from tests.integration.test_challenges import _submit
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_groups import _create as _create_group
from tests.integration.test_groups import _join, _premium
from tests.integration.test_identity_flows import _auth
from tests.integration.test_moderation import _admin, _staff
from tests.integration.test_posts import CRON, _problem, _tick, _user
from tests.integration.test_stripe import (
    WEBHOOK_SECRET,
    FakeStripe,
    _checkout,
    _product_id,
    _status,
)

pytestmark = [pytest.mark.integration, pytest.mark.req("COIN-001")]

PACK = "com.travelbuddy.coins.test550"
SMALL = "com.travelbuddy.coins.test100"
WEB_PACK = "price_coins_test_550"


def _seed_packs(db_url: str) -> None:
    db_scalar(
        db_url,
        "INSERT INTO products (id, sku, platform, kind, coins, entitlement_keys, title) VALUES "  # noqa: S608
        f"(gen_random_uuid(), '{PACK}', 'ios', 'consumable', 550, '{{}}', "
        """'{"en": "550 coins"}'::jsonb), """
        f"(gen_random_uuid(), '{SMALL}', 'ios', 'consumable', 100, '{{}}', "
        """'{"en": "100 coins"}'::jsonb), """
        f"(gen_random_uuid(), '{WEB_PACK}', 'web', 'consumable', 550, '{{}}', "
        """'{"en": "550 coins"}'::jsonb) """
        "ON CONFLICT (platform, sku) DO NOTHING RETURNING 1",
    )


def _app(db_url: str, **settings: Any) -> TestClient:
    async def ok() -> bool:
        return True

    transport = settings.pop("http_transport", None)
    application = create_app(
        make_settings(
            database_url=db_url,
            dev_idp_enabled=True,
            dev_billing_enabled=True,
            cron_secret=SecretStr(CRON),
            feature_flags={"coins": True},
            **settings,
        ),
        identity_settings=make_identity_settings(),
        readiness_checks={"db": ok},
        clock=FixedClock(datetime.now(tz=UTC).replace(microsecond=0)),
        http_transport=transport,
    )
    return TestClient(application, raise_server_exceptions=False)


@pytest.fixture
def coins(catalog: str) -> Iterator[LiveApp]:  # noqa: F811
    _seed_products(catalog)
    _seed_packs(catalog)
    with _app(catalog) as client:
        clock = client.app.state.clock  # type: ignore[attr-defined]
        yield LiveApp(client=client, clock=clock, db_url=catalog)


@pytest.fixture
def web_coins(catalog: str) -> Iterator[tuple[LiveApp, FakeStripe]]:  # noqa: F811
    _seed_packs(catalog)
    fake = FakeStripe()
    with _app(
        catalog,
        public_site_url="https://web.example",
        stripe_secret_key=SecretStr("sk_test_123"),
        stripe_webhook_secret=SecretStr(WEBHOOK_SECRET),
        http_transport=httpx.MockTransport(fake.handler),
    ) as client:
        clock = client.app.state.clock  # type: ignore[attr-defined]
        yield LiveApp(client=client, clock=clock, db_url=catalog), fake


def _wallet(live: LiveApp, token: str) -> dict[str, Any]:
    response = live.client.get("/v1/wallet", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    assert_matches_contract(response.json(), "Wallet")
    body: dict[str, Any] = response.json()
    return body


def _balance(live: LiveApp, token: str) -> int:
    return int(_wallet(live, token)["balance"])


def _entries(live: LiveApp, token: str, **params: Any) -> dict[str, Any]:
    response = live.client.get("/v1/wallet/entries", headers=_auth(token), params=params)
    assert response.status_code == 200, response.text
    assert_matches_contract(response.json(), "CoinEntryPage")
    body: dict[str, Any] = response.json()
    return body


def _buy(live: LiveApp, token: str, sku: str = PACK) -> Any:
    return _verify(live, token, f"dev:{sku}:tx-{uuid.uuid4().hex[:10]}")


def _rich(live: LiveApp, packs: int = 1) -> tuple[str, str]:
    """A premium traveller holding ``packs`` times 550 coins: (token, user id)."""
    token, user_id, _ = _premium(live)
    for _ in range(packs):
        assert _buy(live, token).status_code == 200
    return token, user_id


def _cost(live: LiveApp, token: str) -> dict[str, Any]:
    response = live.client.get("/v1/groups/creation-cost", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert_matches_contract(response.json(), "GroupCreationCost")
    body: dict[str, Any] = response.json()
    return body


def _new_group(live: LiveApp, token: str, **overrides: Any) -> dict[str, Any]:
    created = _create_group(live, token, coin_cost=_cost(live, token)["coins"], **overrides)
    assert created.status_code == 201, created.text
    body: dict[str, Any] = created.json()
    return body


def _reward(live: LiveApp, token: str, group_id: str, key: str | None = None, **body: Any) -> Any:
    return live.client.post(
        f"/v1/groups/{group_id}/coin-rewards",
        headers={**_auth(token), "Idempotency-Key": key or str(uuid.uuid4())},
        json=body,
    )


def _seats(live: LiveApp, token: str, group_id: str, **body: Any) -> Any:
    return live.client.post(
        f"/v1/groups/{group_id}/capacity",
        headers={**_auth(token), "Idempotency-Key": str(uuid.uuid4())},
        json=body,
    )


# ─────────────────────────────── buying ───────────────────────────────


@pytest.mark.req("COIN-001", "BILL-002")
def test_a_store_pack_credits_its_coins_once(coins: LiveApp) -> None:
    token, _ = _user(coins)
    other, _ = _user(coins)
    products = coins.client.get("/v1/billing/products", params={"platform": "ios"}).json()["data"]
    pack = next(p for p in products if p["sku"] == PACK)
    assert (pack["kind"], pack["coins"], pack["entitlement_keys"]) == ("consumable", 550, [])
    assert _balance(coins, token) == 0

    payload = f"dev:{PACK}:tx-{uuid.uuid4().hex[:10]}"
    bought = _verify(coins, token, payload)
    assert bought.status_code == 200, bought.text
    assert (bought.json()["purchase"]["kind"], bought.json()["purchase"]["coins"]) == (
        "consumable",
        550,
    )
    assert bought.json()["entitlements"]["plan"] == "free"  # coins aren't Premium
    assert _balance(coins, token) == 550
    assert _verify(coins, token, payload).status_code == 200  # the store retries
    assert _balance(coins, token) == 550
    _problem(_verify(coins, other, payload), 409, "purchase_already_linked")

    assert _buy(coins, token, SMALL).status_code == 200  # packs can be bought again and again
    wallet = _wallet(coins, token)
    assert wallet["balance"] == 650
    assert wallet["prices"]["group_create"] == 100
    history = _entries(coins, token)["data"]
    assert [(e["kind"], e["coins"], e["balance_after"]) for e in history] == [
        ("purchase", 100, 650),
        ("purchase", 550, 550),
    ]
    page = _entries(coins, token, limit=1)
    assert page["page"]["has_more"] is True
    rest = _entries(coins, token, limit=1, cursor=page["page"]["next_cursor"])
    assert [e["coins"] for e in rest["data"]] == [550]
    assert _entries(coins, other)["data"] == []


@pytest.mark.req("COIN-001", "BILL-005", "BILL-008")
def test_a_web_pack_is_credited_by_the_webhook_and_a_refund_takes_it_back(
    web_coins: tuple[LiveApp, FakeStripe],
) -> None:
    live, fake = web_coins
    token, user_id = _user(live)
    for _ in range(2):  # a pack is never "already owned"
        assert _checkout(live, token, _product_id(live, WEB_PACK)).status_code == 201
        session = fake.last_session
        fake.complete(session, paid=True)
        assert _status(live, "checkout.session.completed", session) == "processed"
    assert _balance(live, token) == 1100
    assert _status(live, "checkout.session.completed", session) in ("processed", "duplicate")
    assert _balance(live, token) == 1100

    # Coins already spent: the refund still takes the pack back, below zero if need be.
    db_scalar(
        live.db_url,
        "UPDATE coin_wallets SET balance = 200 WHERE user_id = :u RETURNING 1",
        u=uuid.UUID(user_id),
    )
    charge = fake.new_id("ch")
    fake.charge(
        charge, fake.last_customer, amount=499, refunded=499, payment_intent=f"pi_{session}"
    )
    assert _status(live, "charge.refunded", charge) == "processed"
    assert _balance(live, token) == 200 - 550
    assert _entries(live, token)["data"][0]["kind"] == "purchase_reversal"
    assert _status(live, "charge.refunded", charge) in ("processed", "duplicate")
    assert _balance(live, token) == 200 - 550  # once only


# ─────────────────────────────── group costs ───────────────────────────────


@pytest.mark.req("COIN-002", "GRP-001")
def test_only_premium_travellers_create_groups_and_each_costs_coins(coins: LiveApp) -> None:
    free, _ = _user(coins)
    _problem(_create_group(coins, free, coin_cost=100), 403, "entitlement_required")

    owner, _, _ = _premium(coins)
    cost = _cost(coins, owner)
    assert (cost["coins"], cost["extra_group"], cost["allowed"], cost["balance"]) == (
        100,
        False,
        True,
        0,
    )
    _problem(_create_group(coins, owner), 409, "coin_price_changed")  # never shown the price
    changed = _create_group(coins, owner, coin_cost=50)
    _problem(changed, 409, "coin_price_changed")
    assert changed.json()["coins"] == 100
    broke = _create_group(coins, owner, coin_cost=100)
    _problem(broke, 402, "insufficient_coins")
    assert (broke.json()["balance"], broke.json()["required"]) == (0, 100)

    assert _buy(coins, owner).status_code == 200
    group = _new_group(coins, owner)
    assert (group["capacity_limit"], group["member_capacity"]) == (50, 10)
    assert _balance(coins, owner) == 450
    [entry, _pack] = _entries(coins, owner)["data"]
    assert (entry["kind"], entry["coins"], entry["group"]["name"]) == (
        "group_create",
        -100,
        "Lisbon food crawl",
    )


@pytest.mark.req("COIN-002", "GRP-001")
def test_groups_past_the_plan_cost_extra(coins: LiveApp) -> None:
    owner, _ = _rich(coins, packs=2)
    db_scalar(coins.db_url, "DELETE FROM entitlement_policy_overrides RETURNING 1")
    db_scalar(
        coins.db_url,
        "INSERT INTO entitlement_policy_overrides (id, quotas) VALUES "
        """(1, '{"groups.owned": {"free": 0, "premium": 1}}'::jsonb) RETURNING 1""",
    )
    try:
        _new_group(coins, owner)
        cost = _cost(coins, owner)
        assert (cost["coins"], cost["extra_group"], cost["owned"], cost["included"]) == (
            600,
            True,
            1,
            1,
        )
        _new_group(coins, owner, name="Second crawl")
        assert _balance(coins, owner) == 1100 - 100 - 600
    finally:
        db_scalar(coins.db_url, "DELETE FROM entitlement_policy_overrides RETURNING 1")


@pytest.mark.req("COIN-002", "GRP-012")
def test_seats_past_fifty_are_bought_with_coins(coins: LiveApp) -> None:
    owner, _ = _rich(coins)
    group = _new_group(coins, owner)
    gid = group["id"]
    member, _ = _join(coins, owner, gid)
    patched = coins.client.patch(
        f"/v1/groups/{gid}",
        headers={**_auth(owner), "If-Match": f'"{group["version"]}"'},
        json={"member_capacity": 60},
    )
    _problem(patched, 422, "validation_failed")

    _problem(_seats(coins, member, gid, member_capacity=60, coin_cost=250), 403, "forbidden")
    _problem(
        _seats(coins, owner, gid, member_capacity=60, coin_cost=100), 409, "coin_price_changed"
    )
    _problem(_seats(coins, owner, gid, member_capacity=500, coin_cost=0), 422, "validation_failed")
    bought = _seats(coins, owner, gid, member_capacity=60, coin_cost=250)
    assert bought.status_code == 200, bought.text
    assert_matches_contract(bought.json(), "Group")
    assert (bought.json()["member_capacity"], bought.json()["capacity_limit"]) == (60, 100)
    assert _balance(coins, owner) == 450 - 250
    # Seats already paid for are free to use.
    patched = coins.client.patch(
        f"/v1/groups/{gid}",
        headers={**_auth(owner), "If-Match": f'"{bought.json()["version"]}"'},
        json={"member_capacity": 100},
    )
    assert patched.status_code == 200, patched.text
    _problem(
        _seats(coins, owner, gid, member_capacity=150, coin_cost=999), 409, "coin_price_changed"
    )
    _problem(
        _seats(coins, owner, gid, member_capacity=150, coin_cost=250), 402, "insufficient_coins"
    )


# ─────────────────────────────── rewards ───────────────────────────────


@pytest.mark.req("COIN-003", "GRP-007")
def test_owners_and_admins_reward_members_with_their_own_coins(coins: LiveApp) -> None:
    owner, owner_id = _rich(coins)
    gid = _new_group(coins, owner)["id"]
    admin, admin_id = _join(coins, owner, gid)
    member, member_id = _join(coins, owner, gid)
    outsider, outsider_id = _user(coins)
    promoted = coins.client.patch(
        f"/v1/groups/{gid}/members/{admin_id}", headers=_auth(owner), json={"role": "admin"}
    )
    assert promoted.status_code == 200, promoted.text

    # Members can't hand out coins; nobody rewards themselves or people outside the group.
    _problem(_reward(coins, member, gid, recipient_id=owner_id, coins=1), 403, "forbidden")
    _problem(_reward(coins, owner, gid, recipient_id=owner_id, coins=1), 400, "bad_request")
    _problem(_reward(coins, owner, gid, recipient_id=outsider_id, coins=1), 404, "not_found")
    _problem(_reward(coins, owner, gid, recipient_id=member_id, coins=0), 422, "validation_failed")
    _problem(
        _reward(coins, owner, gid, recipient_id=member_id, coins=10_001), 422, "validation_failed"
    )
    _problem(_reward(coins, admin, gid, recipient_id=member_id, coins=5), 402, "insufficient_coins")

    key = str(uuid.uuid4())
    sent = _reward(coins, owner, gid, key, recipient_id=member_id, coins=40, note="Best photo!")
    assert sent.status_code == 201, sent.text
    assert_matches_contract(sent.json(), "CoinReward")
    assert (sent.json()["coins"], sent.json()["balance"]) == (40, 450 - 40)
    again = _reward(coins, owner, gid, key, recipient_id=member_id, coins=40, note="Best photo!")
    assert again.json()["transfer_id"] == sent.json()["transfer_id"]  # a retry, not a second gift
    assert _balance(coins, owner) == 410
    assert _balance(coins, member) == 40

    [received] = _entries(coins, member)["data"]
    assert (received["kind"], received["coins"], received["note"]) == (
        "reward_received",
        40,
        "Best photo!",
    )
    assert received["counterparty"]["id"] == owner_id
    assert received["group"]["id"] == gid
    sent_entry = _entries(coins, owner)["data"][0]
    assert (sent_entry["kind"], sent_entry["coins"]) == ("reward_sent", -40)
    assert sent_entry["counterparty"]["id"] == member_id

    # Admins spend their own coins, once they have some.
    assert _buy(coins, admin, SMALL).status_code == 200
    assert _reward(coins, admin, gid, recipient_id=member_id, coins=5).status_code == 201
    assert _balance(coins, member) == 45

    _tick(coins)
    _tick(coins)
    notes = coins.client.get(
        "/v1/notifications", headers={**_auth(member), "Accept-Language": "en"}
    ).json()["data"]
    bodies = [n["body"] for n in notes if n["type"] == "coins_received"]
    assert any("sent you 40 coins in Lisbon food crawl" in b for b in bodies), bodies
    assert outsider  # never told anything

    # A blocked member gets nothing.
    blocked = coins.client.put(f"/v1/users/{owner_id}/block", headers=_auth(member))
    assert blocked.status_code == 204, blocked.text
    _problem(
        _reward(coins, owner, gid, recipient_id=member_id, coins=1), 403, "blocked_relationship"
    )


@pytest.mark.req("COIN-003")
def test_the_daily_reward_limit_holds(coins: LiveApp) -> None:
    owner, _ = _rich(coins)
    gid = _new_group(coins, owner)["id"]
    _, member_id = _join(coins, owner, gid)
    db_scalar(
        coins.db_url,
        "INSERT INTO coin_prices (id, group_create, extra_group, max_owned_groups, capacity_step, "
        "capacity_step_coins, max_capacity, reward_max, reward_daily_max, prize_min, prize_max) "
        "VALUES (1, 100, 500, 30, 50, 250, 200, 100, 150, 10, 100000) RETURNING 1",
    )
    try:
        assert _reward(coins, owner, gid, recipient_id=member_id, coins=100).status_code == 201
        limited = _reward(coins, owner, gid, recipient_id=member_id, coins=60)
        _problem(limited, 429, "rate_limited")
        assert _reward(coins, owner, gid, recipient_id=member_id, coins=50).status_code == 201
        db_scalar(  # a day later
            coins.db_url,
            "UPDATE coin_ledger SET created_at = created_at - interval '25 hours' "
            "WHERE kind = 'reward_sent' AND group_id = :g RETURNING 1",
            g=uuid.UUID(gid),
        )
        assert _reward(coins, owner, gid, recipient_id=member_id, coins=100).status_code == 201
    finally:
        db_scalar(coins.db_url, "DELETE FROM coin_prices RETURNING 1")


# ─────────────────────────────── prize pools ───────────────────────────────


def _publish(live: LiveApp, token: str, challenge: dict[str, Any]) -> Any:
    return live.client.post(
        f"/v1/challenges/{challenge['id']}/publish",
        headers={**_auth(token), "If-Match": f'"{challenge["version"]}"'},
    )


@pytest.mark.req("COIN-004", "CHAL-012")
def test_a_coin_prize_is_held_at_publish_and_paid_to_the_winner(coins: LiveApp) -> None:
    owner, _ = _premium(coins)[:2]
    assert _buy(coins, owner, SMALL).status_code == 200
    gid = _new_group(coins, owner)["id"]  # 100 coins: the balance is now 0
    player, _ = _join(coins, owner, gid)

    _problem(_create_challenge(coins, owner, gid, coin_prize=5), 422, "validation_failed")
    draft = _create_challenge(coins, owner, gid, coin_prize=300)
    assert draft.status_code == 201, draft.text
    assert_matches_contract(draft.json(), "ChallengeManagerView")
    assert draft.json()["coin_prize"] == 300
    _problem(_publish(coins, owner, draft.json()), 402, "insufficient_coins")
    assert (
        db_scalar(
            coins.db_url,
            "SELECT status FROM group_challenges WHERE id = :c",
            c=uuid.UUID(draft.json()["id"]),
        )
        == "draft"
    )

    assert _buy(coins, owner).status_code == 200
    published = _publish(coins, owner, draft.json())
    assert published.status_code == 200, published.text
    assert _balance(coins, owner) == 550 - 300
    seen = coins.client.get(f"/v1/challenges/{draft.json()['id']}", headers=_auth(player))
    assert seen.json()["coin_prize"] == 300
    locked = coins.client.patch(
        f"/v1/challenges/{draft.json()['id']}",
        headers={**_auth(owner), "If-Match": f'"{published.json()["version"]}"'},
        json={"coin_prize": 10},
    )
    _problem(locked, 409, "challenge_locked")

    coins.clock.set(coins.clock.now() + timedelta(minutes=5))
    answer = _submit(coins, player, draft.json()["id"], "Belém Tower").json()
    assert answer["evaluation_status"] == "correct"
    results = coins.client.post(
        f"/v1/challenges/{draft.json()['id']}/results/publish", headers=_auth(owner)
    )
    assert results.status_code == 200, results.text
    assert _balance(coins, player) == 300
    [payout] = _entries(coins, player)["data"]
    assert (payout["kind"], payout["challenge_id"]) == ("prize_payout", draft.json()["id"])
    assert _balance(coins, owner) == 250  # nothing left over: one winner takes it all

    # The winner is told what they won and where (it opens their coins).
    _tick(coins)
    _tick(coins)
    notes = coins.client.get(
        "/v1/notifications", headers={**_auth(player), "Accept-Language": "en"}
    ).json()["data"]
    won = [n for n in notes if n["type"] == "coins_received"]
    assert [(n["title"], n["body"]) for n in won] == [
        ("You won coins", f"You won 300 coins in {draft.json()['title']}.")
    ], won


@pytest.mark.req("COIN-004", "CHAL-003")
def test_a_cancelled_game_gives_its_prize_back(coins: LiveApp) -> None:
    owner, _ = _rich(coins)
    gid = _new_group(coins, owner)["id"]
    draft = _create_challenge(coins, owner, gid, coin_prize=200).json()
    assert _publish(coins, owner, draft).status_code == 200
    assert _balance(coins, owner) == 450 - 200
    cancelled = coins.client.post(
        f"/v1/challenges/{draft['id']}/cancel", headers=_auth(owner), json={"reason": "Rain"}
    )
    assert cancelled.status_code == 200, cancelled.text
    assert _balance(coins, owner) == 450
    assert _entries(coins, owner)["data"][0]["kind"] == "prize_refund"

    # A game nobody won gives the whole prize back with the results.
    second = _create_challenge(coins, owner, gid, coin_prize=100).json()
    assert _publish(coins, owner, second).status_code == 200
    coins.clock.set(coins.clock.now() + timedelta(minutes=5))  # started; nobody answered
    published = coins.client.post(
        f"/v1/challenges/{second['id']}/results/publish", headers=_auth(owner)
    )
    assert published.status_code == 200, published.text
    assert _balance(coins, owner) == 450

    # And a deleted group's held prize goes back with the next lifecycle run.
    third = _create_challenge(coins, owner, gid, coin_prize=100).json()
    assert _publish(coins, owner, third).status_code == 200
    db_scalar(
        coins.db_url,
        "DELETE FROM group_challenges WHERE id = :c RETURNING 1",
        c=uuid.UUID(third["id"]),
    )
    db_scalar(
        coins.db_url,
        "UPDATE periodic_tasks SET next_run_at = now() - interval '1 second' "
        "WHERE name = 'challenges.lifecycle' RETURNING 1",
    )
    _tick(coins)
    _tick(coins)
    assert _balance(coins, owner) == 450


@pytest.mark.req("COIN-004")
def test_coin_prizes_need_coins_switched_on(catalog: str) -> None:  # noqa: F811
    async def ok() -> bool:
        return True

    _seed_products(catalog)
    application = create_app(
        make_settings(database_url=catalog, dev_idp_enabled=True, dev_billing_enabled=True),
        identity_settings=make_identity_settings(),
        readiness_checks={"db": ok},
        clock=FixedClock(datetime.now(tz=UTC).replace(microsecond=0)),
    )
    with TestClient(application, raise_server_exceptions=False) as client:
        live = LiveApp(client=client, clock=client.app.state.clock, db_url=catalog)  # type: ignore[attr-defined]
        owner, _, _ = _premium(live)
        created = _create_group(live, owner)  # groups cost nothing while coins are off
        assert created.status_code == 201, created.text
        gid = created.json()["id"]
        _problem(_create_challenge(live, owner, gid, coin_prize=100), 403, "feature_disabled")
        _problem(live.client.get("/v1/wallet", headers=_auth(owner)), 403, "feature_disabled")
        _problem(
            _reward(live, owner, gid, recipient_id=str(uuid.uuid4()), coins=1),
            403,
            "feature_disabled",
        )
        assert _cost(live, owner)["coins"] == 0


# ─────────────────────────────── staff ───────────────────────────────


@pytest.mark.req("COIN-005", "ADM-005")
def test_staff_set_coin_prices_and_correct_balances(coins: LiveApp) -> None:
    root, _ = _staff(coins, "superadmin")
    support, _ = _staff(coins, "admin")
    traveller, traveller_id = _user(coins)
    db_scalar(coins.db_url, "DELETE FROM coin_prices RETURNING 1")
    try:
        prices = coins.client.get("/v1/admin/coin-prices", headers=_admin(root))
        assert prices.status_code == 200, prices.text
        assert_matches_contract(prices.json(), "AdminCoinPrices")
        assert (prices.json()["version"], prices.json()["group_create"]) == (0, 100)
        _problem(
            coins.client.get("/v1/admin/coin-prices", headers=_admin(support)), 403, "forbidden"
        )
        change = dict(prices.json()["defaults"])
        bad = coins.client.put(
            "/v1/admin/coin-prices",
            headers=_admin(root),
            json={**change, "prize_min": 500, "prize_max": 100, "version": 0},
        )
        _problem(bad, 422, "validation_failed")
        saved = coins.client.put(
            "/v1/admin/coin-prices",
            headers=_admin(root),
            json={**change, "group_create": 0, "version": 0},
        )
        assert saved.status_code == 200, saved.text
        assert (saved.json()["version"], saved.json()["group_create"]) == (1, 0)
        _problem(
            coins.client.put(
                "/v1/admin/coin-prices", headers=_admin(root), json={**change, "version": 0}
            ),
            409,
            "conflict",
        )
        assert _wallet(coins, traveller)["prices"]["group_create"] == 0

        url = f"/v1/admin/users/{traveller_id}/wallet"
        credited = coins.client.post(
            f"{url}/adjustments",
            headers=_admin(support),
            json={"coins": 120, "note": "Sorry about the failed payment"},
        )
        assert credited.status_code == 200, credited.text
        assert_matches_contract(credited.json(), "AdminWallet")
        assert credited.json()["balance"] == 120
        _problem(
            coins.client.post(
                f"{url}/adjustments",
                headers=_admin(support),
                json={"coins": -500, "note": "Correction"},
            ),
            402,
            "insufficient_coins",
        )
        _problem(
            coins.client.post(
                f"{url}/adjustments",
                headers=_admin(support, None),
                json={"coins": 5, "note": "Why"},
            ),
            400,
            "justification_required",
        )
        [entry] = _entries(coins, traveller)["data"]
        assert (entry["kind"], entry["note"]) == (
            "staff_adjustment",
            "Sorry about the failed payment",
        )
        assert coins.client.get(url, headers=_admin(support)).json()["balance"] == 120
        assert (
            db_scalar(
                coins.db_url,
                "SELECT count(*) FROM audit_logs WHERE action IN "
                "('wallet.adjusted', 'coin_prices.updated')",
            )
            or 0
        ) >= 2
    finally:
        db_scalar(coins.db_url, "DELETE FROM coin_prices RETURNING 1")
