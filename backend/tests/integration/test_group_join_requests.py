"""Public and unlisted groups (GRP-004) and join requests (GRP-006), each behind its flag:
``group_public_visibility`` lets owners open a group and lists public ones on their destination;
``group_join_requests`` lets ``request_to_join`` groups take requests that admins review."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.time import FixedClock
from app.main import create_app
from app.modules.notifications.domain import GROUP_JOIN_REQUEST_TEXTS
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_billing import (
    CRON,
    _event,
    _seed_products,
    store,  # noqa: F401 - dev billing app fixture
)
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_groups import _group, _invite_link, _join, _premium, _redeem
from tests.integration.test_identity_flows import _auth
from tests.integration.test_posts import _destination, _problem, _tick, _user

pytestmark = pytest.mark.integration


def _live(database_url: str, flags: dict[str, bool]) -> Iterator[LiveApp]:
    async def ok() -> bool:
        return True

    _seed_products(database_url)
    clock = FixedClock(datetime.now(tz=UTC).replace(microsecond=0))
    application = create_app(
        make_settings(
            database_url=database_url,
            dev_idp_enabled=True,
            dev_billing_enabled=True,
            cron_secret=SecretStr(CRON),
            feature_flags=flags,
        ),
        identity_settings=make_identity_settings(),
        readiness_checks={"db": ok},
        clock=clock,
    )
    with TestClient(application, raise_server_exceptions=False) as client:
        yield LiveApp(client=client, clock=clock, db_url=database_url)


@pytest.fixture
def flagged(catalog: str) -> Iterator[LiveApp]:  # noqa: F811
    """Join requests on, public groups off."""
    yield from _live(catalog, {"group_join_requests": True})


@pytest.fixture
def opened(catalog: str) -> Iterator[LiveApp]:  # noqa: F811
    """Both flags on."""
    yield from _live(catalog, {"group_join_requests": True, "group_public_visibility": True})


def _ask(live: LiveApp, token: str, group_id: str, message: str | None = None) -> Any:
    return live.client.post(
        f"/v1/groups/{group_id}/join-requests",
        headers={**_auth(token), "Idempotency-Key": str(uuid.uuid4())},
        json={"message": message} if message is not None else None,
    )


def _public(live: LiveApp, token: str, **overrides: Any) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "visibility": "public",
        "join_policy": "request_to_join",
        "name": f"Open trip {uuid.uuid4().hex[:6]}",
        **overrides,
    }
    group = _group(live, token, **fields)
    assert (group["visibility"], group["join_policy"]) == (
        overrides.get("visibility", "public"),
        "request_to_join",
    )
    return group


def _requests(live: LiveApp, token: str, group_id: str) -> list[dict[str, Any]]:
    response = live.client.get(f"/v1/groups/{group_id}/join-requests", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert_matches_contract(response.json(), "GroupJoinRequestPage")
    data: list[dict[str, Any]] = response.json()["data"]
    return data


def _notes(live: LiveApp, token: str) -> list[dict[str, Any]]:
    _tick(live)
    _tick(live)
    data: list[dict[str, Any]] = live.client.get("/v1/notifications", headers=_auth(token)).json()[
        "data"
    ]
    return [n for n in data if n["type"] == "group_join_request"]


# ─────────────────────────────── flags ───────────────────────────────


@pytest.mark.req("GRP-006", "GRP-004")
def test_join_requests_and_public_groups_are_off_by_default(store: LiveApp) -> None:  # noqa: F811
    owner, _, _ = _premium(store)
    group = _group(store, owner)
    outsider, _ = _user(store)
    _problem(_ask(store, outsider, group["id"]), 403, "feature_disabled")
    listed = store.client.get(f"/v1/groups/{group['id']}/join-requests", headers=_auth(owner))
    _problem(listed, 403, "feature_disabled")
    destination = _destination(store, "portugal/lisbon")
    problem = _problem(
        store.client.get(f"/v1/destinations/{destination}/groups"), 403, "feature_disabled"
    )
    assert problem["feature_key"] == "group_public_visibility"
    # Owners can't open a group while the flags are off.
    gid, version = group["id"], group["version"]
    for change, flag in (
        ({"visibility": "unlisted"}, "group_public_visibility"),
        ({"join_policy": "request_to_join"}, "group_join_requests"),
    ):
        problem = _problem(
            store.client.patch(
                f"/v1/groups/{gid}",
                headers={**_auth(owner), "If-Match": f'"{version}"'},
                json=change,
            ),
            403,
            "feature_disabled",
        )
        assert problem["feature_key"] == flag
    # Members still see their group's card; outsiders get nothing.
    card = store.client.get(f"/v1/groups/{gid}/card", headers=_auth(owner))
    assert card.status_code == 200, card.text
    assert_matches_contract(card.json(), "GroupCard")
    assert card.json()["is_member"] is True
    _problem(store.client.get(f"/v1/groups/{gid}/card", headers=_auth(outsider)), 404, "not_found")


@pytest.mark.req("GRP-006", "GRP-002")
def test_with_the_flag_on_invite_only_groups_take_no_requests(flagged: LiveApp) -> None:
    owner, _, _ = _premium(flagged)
    group = _group(flagged, owner)
    member, _ = _join(flagged, owner, group["id"])
    outsider, _ = _user(flagged)
    base = f"/v1/groups/{group['id']}/join-requests"
    _problem(_ask(flagged, outsider, group["id"]), 404, "not_found")
    assert _requests(flagged, owner, group["id"]) == []
    _problem(flagged.client.get(base, headers=_auth(member)), 403, "forbidden")
    missing = f"{base}/{uuid.uuid4()}"
    _problem(flagged.client.post(f"{missing}/approve", headers=_auth(owner)), 404, "not_found")
    _problem(flagged.client.post(f"{missing}/reject", headers=_auth(member)), 403, "forbidden")
    # Without public groups, request_to_join can't be chosen: private groups are invite-only.
    problem = _problem(
        flagged.client.patch(
            f"/v1/groups/{group['id']}",
            headers={**_auth(owner), "If-Match": '"1"'},
            json={"join_policy": "request_to_join"},
        ),
        422,
        "validation_failed",
    )
    assert problem["errors"][0]["field"] == "/join_policy"


# ─────────────────────────────── cards and discovery ───────────────────────────────


@pytest.mark.req("GRP-004")
def test_outsiders_see_only_the_public_card(opened: LiveApp) -> None:
    owner, owner_id, _ = _premium(opened)
    public = _public(opened, owner, description="Tascas and miradouros.")
    unlisted = _public(opened, owner, visibility="unlisted")
    private = _group(opened, owner)
    outsider, _ = _user(opened)

    # The full group (members, chat) stays members-only.
    _problem(
        opened.client.get(f"/v1/groups/{public['id']}", headers=_auth(outsider)), 404, "not_found"
    )
    _problem(
        opened.client.get(f"/v1/groups/{public['id']}/members", headers=_auth(outsider)),
        404,
        "not_found",
    )
    for group in (public, unlisted):
        card = opened.client.get(f"/v1/groups/{group['id']}/card", headers=_auth(outsider))
        assert card.status_code == 200, card.text
        assert_matches_contract(card.json(), "GroupCard")
        body = card.json()
        assert body["name"] == group["name"]
        assert body["member_count"] == 1
        assert (body["is_member"], body["my_join_request"]) == (False, None)
        for private_field in ("owner", "conversation_id", "my_membership", "members"):
            assert private_field not in body
        # Anyone holding the link sees it, signed in or not.
        assert opened.client.get(f"/v1/groups/{group['id']}/card").status_code == 200
    _problem(
        opened.client.get(f"/v1/groups/{private['id']}/card", headers=_auth(outsider)),
        404,
        "not_found",
    )

    # Only public groups are listed on their destination, newest first.
    destination = _destination(opened, "portugal/lisbon")
    listed = opened.client.get(
        f"/v1/destinations/{destination}/groups", headers=_auth(outsider), params={"limit": 50}
    )
    assert listed.status_code == 200, listed.text
    assert_matches_contract(listed.json(), "GroupCardPage")
    ids = [g["id"] for g in listed.json()["data"]]
    assert public["id"] in ids
    assert unlisted["id"] not in ids
    assert private["id"] not in ids
    anonymous = opened.client.get(f"/v1/destinations/{destination}/groups", params={"limit": 50})
    assert public["id"] in [g["id"] for g in anonymous.json()["data"]]
    _problem(opened.client.get(f"/v1/destinations/{uuid.uuid4()}/groups"), 404, "not_found")

    # A block either way hides the owner's groups.
    blocked = opened.client.put(f"/v1/users/{owner_id}/block", headers=_auth(outsider))
    assert blocked.status_code == 204
    hidden = opened.client.get(
        f"/v1/destinations/{destination}/groups", headers=_auth(outsider), params={"limit": 50}
    )
    assert public["id"] not in [g["id"] for g in hidden.json()["data"]]
    _problem(
        opened.client.get(f"/v1/groups/{public['id']}/card", headers=_auth(outsider)),
        404,
        "not_found",
    )
    _problem(_ask(opened, outsider, public["id"]), 404, "not_found")


@pytest.mark.req("GRP-004")
def test_discovery_pages_and_skips_ended_and_archived_groups(opened: LiveApp) -> None:
    owner, _, _ = _premium(opened)
    destination = _destination(opened, "portugal/lisbon")
    today = opened.clock.now().date()
    ended = _public(
        opened,
        owner,
        primary_destination_id=destination,
        start_date=str(today - timedelta(days=10)),
        end_date=str(today - timedelta(days=1)),
    )
    archived = _public(opened, owner, primary_destination_id=destination)
    assert (
        opened.client.post(f"/v1/groups/{archived['id']}/archive", headers=_auth(owner)).status_code
        == 200
    )
    live = [_public(opened, owner, primary_destination_id=destination) for _ in range(3)]
    seen: list[str] = []
    cursor = None
    while True:
        params: dict[str, Any] = {"limit": 2, **({"cursor": cursor} if cursor else {})}
        page = opened.client.get(f"/v1/destinations/{destination}/groups", params=params).json()
        seen += [g["id"] for g in page["data"]]
        cursor = page["page"]["next_cursor"]
        if not cursor:
            break
    assert seen[:3] == [g["id"] for g in reversed(live)]
    assert ended["id"] not in seen
    assert archived["id"] not in seen


# ─────────────────────────────── asking and reviewing ───────────────────────────────


@pytest.mark.req("GRP-006", "GRP-008", "GRP-012")
def test_ask_review_and_join(opened: LiveApp) -> None:
    owner, _, _ = _premium(opened)
    group = _public(opened, owner, member_capacity=3)
    gid = group["id"]
    admin, admin_id = _join(opened, owner, gid)
    assert (
        opened.client.patch(
            f"/v1/groups/{gid}/members/{admin_id}", headers=_auth(owner), json={"role": "admin"}
        ).status_code
        == 200
    )
    alice, alice_id = _user(opened)  # free account: joining never needs premium
    bob, _ = _user(opened)

    asked = _ask(opened, alice, gid, "  We'll be in Lisbon the same week!  ")
    assert asked.status_code == 201, asked.text
    assert_matches_contract(asked.json(), "GroupJoinRequest")
    request = asked.json()
    assert request["status"] == "pending"
    assert request["message"] == "We'll be in Lisbon the same week!"
    assert request["user"]["id"] == alice_id
    _problem(_ask(opened, alice, gid), 409, "conflict")  # one pending request per group

    # The requester sees it on the card; the owner and admins are told.
    card = opened.client.get(f"/v1/groups/{gid}/card", headers=_auth(alice)).json()
    assert card["my_join_request"]["id"] == request["id"]
    for reviewer in (owner, admin):
        [note] = _notes(opened, reviewer)
        assert (note["entity_type"], note["entity_id"]) == ("group", gid)
        assert group["name"] in note["body"]

    listed = _requests(opened, admin, gid)
    assert [r["id"] for r in listed] == [request["id"]]
    assert listed[0]["user"]["id"] == alice_id
    bob_request = _ask(opened, bob, gid).json()

    approved = opened.client.post(
        f"/v1/groups/{gid}/join-requests/{request['id']}/approve", headers=_auth(admin)
    )
    assert approved.status_code == 200, approved.text
    assert_matches_contract(approved.json(), "GroupMember")
    assert (approved.json()["user"]["id"], approved.json()["role"]) == (alice_id, "member")
    joined = opened.client.get(f"/v1/groups/{gid}", headers=_auth(alice))
    assert joined.status_code == 200
    assert joined.json()["member_count"] == 3
    _problem(
        opened.client.post(
            f"/v1/groups/{gid}/join-requests/{request['id']}/reject", headers=_auth(owner)
        ),
        409,
        "conflict",
    )
    [answer] = _notes(opened, alice)
    assert answer["title"] in GROUP_JOIN_REQUEST_TEXTS["approved"][0].values()
    assert answer["actor"] is None  # the reviewer isn't named
    assert group["name"] in answer["body"]

    # The group is now full: asking and approving both stop at the capacity.
    carol, _ = _user(opened)
    _problem(_ask(opened, carol, gid), 409, "group_capacity_reached")
    _problem(
        opened.client.post(
            f"/v1/groups/{gid}/join-requests/{bob_request['id']}/approve", headers=_auth(owner)
        ),
        409,
        "group_capacity_reached",
    )
    declined = opened.client.post(
        f"/v1/groups/{gid}/join-requests/{bob_request['id']}/reject", headers=_auth(owner)
    )
    assert declined.status_code == 204, declined.text
    [declined_note] = _notes(opened, bob)
    assert declined_note["body"] in {
        text.format(group=group["name"])
        for text in GROUP_JOIN_REQUEST_TEXTS["declined"][1].values()
    }
    assert _requests(opened, owner, gid) == []


@pytest.mark.req("GRP-006")
def test_cancel_messages_and_restrictions(opened: LiveApp) -> None:
    owner, _, _ = _premium(opened)
    group = _public(opened, owner, visibility="unlisted")
    gid = group["id"]
    member, _ = _join(opened, owner, gid)
    alice, _ = _user(opened)

    # Members don't ask; strangers' notes go through the filter and the link limit.
    _problem(_ask(opened, member, gid), 409, "conflict")
    filtered = _problem(_ask(opened, alice, gid, "Hey, send nudes"), 422, "validation_failed")
    assert filtered["errors"][0] == {
        "field": "/message",
        "code": "message_filtered",
        "message": filtered["errors"][0]["message"],
    }
    _problem(
        _ask(opened, alice, gid, "See https://a.example and https://b.example"),
        422,
        "link_limit_exceeded",
    )
    too_long = _ask(opened, alice, gid, "x" * 301)
    assert too_long.status_code == 422

    request = _ask(opened, alice, gid).json()
    assert request["message"] is None
    base = f"/v1/groups/{gid}/join-requests/{request['id']}"
    _problem(opened.client.post(f"{base}/cancel", headers=_auth(member)), 404, "not_found")
    for _ in range(2):  # idempotent
        assert opened.client.post(f"{base}/cancel", headers=_auth(alice)).status_code == 204
    assert _requests(opened, owner, gid) == []
    assert (
        opened.client.get(f"/v1/groups/{gid}/card", headers=_auth(alice)).json()["my_join_request"]
        is None
    )
    _problem(opened.client.post(f"{base}/approve", headers=_auth(owner)), 409, "conflict")

    # Ask again, then the group goes invite-only: pending requests lapse.
    again = _ask(opened, alice, gid)
    assert again.status_code == 201, again.text
    current = opened.client.get(f"/v1/groups/{gid}", headers=_auth(owner)).json()
    changed = opened.client.patch(
        f"/v1/groups/{gid}",
        headers={**_auth(owner), "If-Match": f'"{current["version"]}"'},
        json={"join_policy": "invite_only"},
    )
    assert changed.status_code == 200, changed.text
    assert _requests(opened, owner, gid) == []
    _problem(_ask(opened, alice, gid), 403, "forbidden")
    status = db_scalar(
        opened.db_url,
        "SELECT status FROM group_join_requests WHERE id = :id",
        id=uuid.UUID(again.json()["id"]),
    )
    assert status == "cancelled"


@pytest.mark.req("GRP-006", "GRP-009")
def test_lapsed_groups_list_and_decline_but_do_not_approve(opened: LiveApp) -> None:
    owner, _, transaction = _premium(opened)
    group = _public(opened, owner)
    gid = group["id"]
    alice, _ = _user(opened)
    bob, _ = _user(opened)
    first = _ask(opened, alice, gid).json()
    second = _ask(opened, bob, gid).json()
    assert _event(opened, owner, transaction, "refunded") == "processed"  # no admin grace

    assert len(_requests(opened, owner, gid)) == 2
    problem = _problem(
        opened.client.post(
            f"/v1/groups/{gid}/join-requests/{first['id']}/approve", headers=_auth(owner)
        ),
        403,
        "entitlement_required",
    )
    assert problem["entitlement"] == "members.approve"
    assert (
        opened.client.post(
            f"/v1/groups/{gid}/join-requests/{second['id']}/reject", headers=_auth(owner)
        ).status_code
        == 204
    )


@pytest.mark.req("GRP-006", "SAFE-001")
def test_blocks_hide_requests_from_the_reviewer(opened: LiveApp) -> None:
    owner, _, _ = _premium(opened)
    group = _public(opened, owner)
    gid = group["id"]
    admin, admin_id = _join(opened, owner, gid)
    opened.client.patch(
        f"/v1/groups/{gid}/members/{admin_id}", headers=_auth(owner), json={"role": "admin"}
    )
    alice, alice_id = _user(opened)
    request = _ask(opened, alice, gid).json()
    assert opened.client.put(f"/v1/users/{alice_id}/block", headers=_auth(admin)).status_code == 204
    assert _requests(opened, admin, gid) == []
    _problem(
        opened.client.post(
            f"/v1/groups/{gid}/join-requests/{request['id']}/approve", headers=_auth(admin)
        ),
        404,
        "not_found",
    )
    # The owner isn't in a block with Alice and still sees it.
    assert [r["id"] for r in _requests(opened, owner, gid)] == [request["id"]]


@pytest.mark.req("GRP-006", "GRP-005")
def test_joining_by_invitation_settles_a_pending_request(opened: LiveApp) -> None:
    owner, _, _ = _premium(opened)
    group = _public(opened, owner)
    gid = group["id"]
    alice, _ = _user(opened)
    request = _ask(opened, alice, gid).json()
    link = _invite_link(opened, owner, gid, max_uses=1)
    assert _redeem(opened, alice, link["token"]).status_code == 200
    assert _requests(opened, owner, gid) == []
    status = db_scalar(
        opened.db_url,
        "SELECT status FROM group_join_requests WHERE id = :id",
        id=uuid.UUID(request["id"]),
    )
    assert status == "cancelled"


@pytest.mark.req("GRP-006", "AUTH-011")
def test_join_requests_are_exported_and_erased_with_the_account(opened: LiveApp) -> None:
    owner, _, _ = _premium(opened)
    group = _public(opened, owner)
    alice, alice_id = _user(opened)
    request = _ask(opened, alice, group["id"], "Hello!").json()
    from app.modules.groups.service import export_user_data

    async def exported() -> dict[str, Any]:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        engine = create_async_engine(opened.db_url)
        try:
            async with async_sessionmaker(engine)() as session:
                return await export_user_data(session, uuid.UUID(alice_id))
        finally:
            await engine.dispose()

    import asyncio

    data = asyncio.run(exported())
    [row] = data["group_join_requests"]
    assert (str(row["id"]), row["message"]) == (request["id"], "Hello!")
    assert "reviewed_by" not in row
    # Rows go with the account (foreign key cascade).
    delete_rule = db_scalar(
        opened.db_url,
        """
        SELECT rc.delete_rule FROM information_schema.referential_constraints rc
        JOIN information_schema.key_column_usage k ON k.constraint_name = rc.constraint_name
        WHERE k.table_name = 'group_join_requests' AND k.column_name = 'user_id'
        """,
    )
    assert delete_rule == "CASCADE"
