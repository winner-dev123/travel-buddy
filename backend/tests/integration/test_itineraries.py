"""Travel itinerary end to end (ADR-0043; ITIN-001..008): Premium-only records of trips taken,
ordered visits, privacy, the lock when Premium ends, photos, companions, erasure and export."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.config import AppEnv
from app.core.time import FixedClock
from app.main import create_app
from app.modules.media.config import MediaSettings
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_billing import MONTHLY, _event, _seed_products, _verify
from tests.integration.test_data_exports import _archive, _request, _requests
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_identity_flows import _auth
from tests.integration.test_media import _finalize, _upload
from tests.integration.test_places import _document, _ingest, _place_id
from tests.integration.test_posts import CRON, _destination, _problem, _tick, _user
from tests.integration.test_trip_visibility import _connect
from tests.unit.test_media_processing import jpeg_with_gps

pytestmark = pytest.mark.integration


def _build(db_url: str, flags: dict[str, bool] | None = None) -> Iterator[LiveApp]:
    _seed_products(db_url)
    clock = FixedClock(datetime.now(tz=UTC).replace(microsecond=0))

    async def ok() -> bool:
        return True

    application = create_app(
        make_settings(
            database_url=db_url,
            dev_idp_enabled=True,
            dev_billing_enabled=True,
            cron_secret=SecretStr(CRON),
            feature_flags=flags or {},
        ),
        identity_settings=make_identity_settings(),
        media_settings=MediaSettings(
            _env_file=None,  # type: ignore[call-arg]
            app_env=AppEnv.TEST,
            media_storage="local",
            media_local_base_url="http://testserver",
        ),
        readiness_checks={"db": ok},
        clock=clock,
    )
    with TestClient(application, raise_server_exceptions=False) as client:
        yield LiveApp(client=client, clock=clock, db_url=db_url)


@pytest.fixture
def live(catalog: str) -> Iterator[LiveApp]:  # noqa: F811
    yield from _build(catalog)


def _premium(live: LiveApp) -> tuple[str, str, str]:
    """A Premium traveller: (token, user id, store transaction)."""
    token, user_id = _user(live)
    transaction = f"tx-{uuid.uuid4().hex[:10]}"
    assert _verify(live, token, f"dev:{MONTHLY}:{transaction}").status_code == 200
    return token, user_id, transaction


def _create(live: LiveApp, token: str, **body: Any) -> Any:
    return live.client.post(
        "/v1/itineraries",
        headers={**_auth(token), "Idempotency-Key": str(uuid.uuid4())},
        json={"title": "Lisbon in spring", **body},
    )


def _itinerary(live: LiveApp, token: str, **body: Any) -> dict[str, Any]:
    created = _create(live, token, **body)
    assert created.status_code == 201, created.text
    assert_matches_contract(created.json(), "TravelItinerary")
    data: dict[str, Any] = created.json()
    return data


def _write(
    live: LiveApp, token: str, method: str, url: str, version: int | None, body: Any = None
) -> Any:
    headers = _auth(token)
    if version is not None:
        headers["If-Match"] = f'"{version}"'
    kwargs: dict[str, Any] = {"headers": headers}
    if body is not None:
        kwargs["json"] = body
    return getattr(live.client, method)(url, **kwargs)


def _ok(response: Any, status: int = 200) -> dict[str, Any]:
    assert response.status_code == status, response.text
    assert_matches_contract(response.json(), "TravelItinerary")
    assert response.headers["etag"] == f'"{response.json()["version"]}"'
    data: dict[str, Any] = response.json()
    return data


def _add(live: LiveApp, token: str, itinerary: dict[str, Any], **visit: Any) -> dict[str, Any]:
    return _ok(
        _write(
            live,
            token,
            "post",
            f"/v1/itineraries/{itinerary['id']}/visits",
            itinerary["version"],
            visit,
        ),
        201,
    )


def _visit(
    live: LiveApp, token: str, itinerary: dict[str, Any], visit_id: str, **patch: Any
) -> Any:
    return _write(
        live,
        token,
        "patch",
        f"/v1/itineraries/{itinerary['id']}/visits/{visit_id}",
        itinerary["version"],
        patch,
    )


def _get(live: LiveApp, token: str, itinerary_id: str) -> Any:
    return live.client.get(f"/v1/itineraries/{itinerary_id}", headers=_auth(token))


def _mine(live: LiveApp, token: str) -> list[dict[str, Any]]:
    response = live.client.get("/v1/itineraries", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert_matches_contract(response.json(), "TravelItinerarySummaryPage")
    data: list[dict[str, Any]] = response.json()["data"]
    return data


def _shared(live: LiveApp, token: str) -> list[str]:
    response = live.client.get("/v1/itineraries/shared", headers=_auth(token))
    assert response.status_code == 200, response.text
    assert_matches_contract(response.json(), "TravelItinerarySummaryPage")
    return [row["id"] for row in response.json()["data"]]


def _locked(response: Any) -> None:
    body = _problem(response, 403, "entitlement_required")
    assert body["entitlement"] == "itinerary"


@pytest.mark.req("ITIN-001", "ITIN-002", "ITIN-003", "ITIN-004")
def test_premium_travellers_record_trips_and_their_visits_in_order(live: LiveApp) -> None:
    free, _ = _user(live)
    _locked(live.client.get("/v1/itineraries", headers=_auth(free)))
    _locked(_create(live, free))

    token, user_id, _ = _premium(live)
    _ingest(live, _document())
    belem = _place_id(live, "belem-tower")
    lisbon = _destination(live, "portugal/lisbon")

    trip = _itinerary(live, token, start_date="2026-04-02", end_date="2026-04-06")
    assert (trip["owner"]["id"], trip["role"], trip["privacy"]) == (user_id, "owner", "private")
    assert trip["visits"] == []
    _problem(
        _create(live, token, start_date="2026-04-06", end_date="2026-04-02"),
        422,
        "validation_failed",
    )

    # Where: a destination (its centre), a catalog place (its point), a dropped pin (~110 m).
    trip = _add(
        live, token, trip, destination_id=lisbon, arrived_on="2026-04-02", left_on="2026-04-05"
    )
    trip = _add(live, token, trip, place_id=belem, arrived_on="2026-04-03", left_on="2026-04-03")
    trip = _add(
        live, token, trip, location={"lat": 38.6912345, "lng": -9.2156789}, label="Our picnic spot"
    )
    first, tower, pin = trip["visits"]
    assert first["destination"]["id"] == lisbon
    assert first["name"] == "Lisbon"
    assert (first["nights"], tower["nights"], pin["nights"]) == (3, 0, None)
    assert tower["place"]["id"] == belem
    assert tower["location"] == tower["place"]["location"]
    assert pin["location"] == {"lat": 38.691, "lng": -9.216}
    assert (pin["name"], pin["label"]) == ("Our picnic spot", "Our picnic spot")
    _problem(
        _write(live, token, "post", f"/v1/itineraries/{trip['id']}/visits", trip["version"], {}),
        422,
        "validation_failed",
    )
    _problem(
        _write(
            live,
            token,
            "post",
            f"/v1/itineraries/{trip['id']}/visits",
            trip["version"],
            {"place_id": str(uuid.uuid4())},
        ),
        422,
        "validation_failed",
    )

    # Inserted first; then the owner puts them in another order.
    trip = _add(live, token, trip, destination_id=lisbon, label="Airport", position=0)
    assert [v["name"] for v in trip["visits"]] == [
        "Airport",
        "Lisbon",
        "Belém Tower",
        "Our picnic spot",
    ]
    assert [v["position"] for v in trip["visits"]] == [0, 1, 2, 3]
    order = [trip["visits"][i]["id"] for i in (1, 3, 2, 0)]
    url = f"/v1/itineraries/{trip['id']}/visits/order"
    _problem(
        _write(live, token, "put", url, None, {"visit_ids": order}), 428, "precondition_required"
    )
    _problem(_write(live, token, "put", url, 1, {"visit_ids": order}), 412, "precondition_failed")
    _problem(
        _write(live, token, "put", url, trip["version"], {"visit_ids": order[:3]}),
        422,
        "validation_failed",
    )
    trip = _ok(_write(live, token, "put", url, trip["version"], {"visit_ids": order}))
    assert [v["id"] for v in trip["visits"]] == order

    # A visit's days, notes and name change; the last day can't come before the first.
    visit = trip["visits"][0]["id"]
    trip = _ok(_visit(live, token, trip, visit, notes="Pastéis at 8 am", left_on="2026-04-06"))
    assert (trip["visits"][0]["notes"], trip["visits"][0]["nights"]) == ("Pastéis at 8 am", 4)
    _problem(_visit(live, token, trip, visit, arrived_on="2026-04-09"), 422, "validation_failed")
    trip = _ok(_visit(live, token, trip, visit, place_id=belem))  # where it was, as a whole
    assert (trip["visits"][0]["place"]["id"], trip["visits"][0]["destination"]) == (belem, None)

    # Title, dates and privacy; then a visit goes.
    trip = _ok(
        _write(
            live,
            token,
            "patch",
            f"/v1/itineraries/{trip['id']}",
            trip["version"],
            {"title": "Lisbon, again", "privacy": "connections"},
        )
    )
    assert (trip["title"], trip["privacy"]) == ("Lisbon, again", "connections")
    trip = _ok(
        _write(
            live,
            token,
            "delete",
            f"/v1/itineraries/{trip['id']}/visits/{trip['visits'][-1]['id']}",
            trip["version"],
        )
    )
    assert [v["position"] for v in trip["visits"]] == [0, 1, 2]

    # Newest trip first, with the stops the overview map shows.
    older = _itinerary(live, token, title="Porto", start_date="2025-08-01")
    undated = _itinerary(live, token, title="Some day")
    listed = _mine(live, token)
    assert [row["id"] for row in listed] == [undated["id"], trip["id"], older["id"]]
    assert [s["id"] for s in listed[1]["stops"]] == [v["id"] for v in trip["visits"]]
    page = live.client.get("/v1/itineraries", headers=_auth(token), params={"limit": 2}).json()
    assert page["page"]["has_more"] is True
    rest = live.client.get(
        "/v1/itineraries",
        headers=_auth(token),
        params={"limit": 2, "cursor": page["page"]["next_cursor"]},
    ).json()
    assert [row["id"] for row in rest["data"]] == [older["id"]]

    deleted = live.client.delete(f"/v1/itineraries/{older['id']}", headers=_auth(token))
    assert deleted.status_code == 204, deleted.text
    _problem(_get(live, token, older["id"]), 404, "not_found")
    assert older["id"] not in [row["id"] for row in _mine(live, token)]
    free = _premium(live)[0]
    assert _mine(live, free) == []  # nobody else's
    _problem(_get(live, free, trip["id"]), 404, "not_found")


@pytest.mark.req("ITIN-006")
def test_itineraries_are_shared_only_as_their_owner_chose(live: LiveApp) -> None:
    owner, owner_id, _ = _premium(live)
    companion, companion_id = _user(live)  # viewers need no Premium
    friend, friend_id = _user(live)
    stranger, _ = _user(live)
    _connect(live, companion, owner, owner_id)
    _connect(live, friend, owner, owner_id)
    trip = _itinerary(live, owner)
    trip = _add(live, owner, trip, destination_id=_destination(live, "portugal/lisbon"))
    trip = _ok(
        _visit(live, owner, trip, trip["visits"][0]["id"], companions=[{"user_id": companion_id}])
    )

    # Private: the owner only, tagged or not.
    for token in (companion, friend, stranger):
        _problem(_get(live, token, trip["id"]), 404, "not_found")
    assert _shared(live, companion) == []

    def privacy(value: str) -> dict[str, Any]:
        return _ok(
            _write(
                live,
                owner,
                "patch",
                f"/v1/itineraries/{trip['id']}",
                trip["version"],
                {"privacy": value},
            )
        )

    trip = privacy("companions")
    seen = _get(live, companion, trip["id"])
    assert seen.status_code == 200, seen.text
    assert_matches_contract(seen.json(), "TravelItinerary")
    assert seen.json()["role"] == "viewer"
    assert seen.json()["visits"][0]["companions"][0]["user"]["id"] == companion_id
    _problem(_get(live, friend, trip["id"]), 404, "not_found")
    _problem(_get(live, stranger, trip["id"]), 404, "not_found")
    assert _shared(live, companion) == [trip["id"]]
    assert _shared(live, friend) == []
    # Reading is not editing.
    _problem(
        _write(
            live,
            companion,
            "patch",
            f"/v1/itineraries/{trip['id']}",
            trip["version"],
            {"title": "x"},
        ),
        403,
        "forbidden",
    )
    _problem(
        _write(
            live,
            stranger,
            "patch",
            f"/v1/itineraries/{trip['id']}",
            trip["version"],
            {"title": "x"},
        ),
        404,
        "not_found",
    )

    trip = privacy("connections")
    assert _get(live, friend, trip["id"]).status_code == 200
    assert _get(live, companion, trip["id"]).status_code == 200
    _problem(_get(live, stranger, trip["id"]), 404, "not_found")
    assert _shared(live, friend) == [trip["id"]]

    # Blocking hides it both ways.
    blocked = live.client.put(f"/v1/users/{friend_id}/block", headers=_auth(owner))
    assert blocked.status_code in (200, 204), blocked.text
    _problem(_get(live, friend, trip["id"]), 404, "not_found")
    assert _shared(live, friend) == []


@pytest.mark.req("ITIN-001")
def test_without_premium_itineraries_are_kept_locked_and_come_back_with_it(live: LiveApp) -> None:
    owner, owner_id, transaction = _premium(live)
    friend, _ = _user(live)
    _connect(live, friend, owner, owner_id)
    trip = _itinerary(live, owner, privacy="connections", start_date="2026-05-01")
    trip = _add(live, owner, trip, destination_id=_destination(live, "portugal/lisbon"), notes="x")
    assert _get(live, friend, trip["id"]).status_code == 200

    assert _event(live, owner, transaction, "expired") == "processed"
    _locked(live.client.get("/v1/itineraries", headers=_auth(owner)))
    _locked(_get(live, owner, trip["id"]))
    _locked(_create(live, owner))
    _locked(
        _write(
            live, owner, "patch", f"/v1/itineraries/{trip['id']}", trip["version"], {"title": "y"}
        )
    )
    _locked(_add_raw(live, owner, trip))
    # Viewers lose it too, without learning why; nothing is deleted.
    _problem(_get(live, friend, trip["id"]), 404, "not_found")
    assert _shared(live, friend) == []
    assert (
        db_scalar(
            live.db_url,
            "SELECT count(*) FROM travel_itinerary_visits WHERE itinerary_id = :i",
            i=uuid.UUID(trip["id"]),
        )
        == 1
    )

    # Premium again (a new subscription): everything back, unchanged.
    assert _verify(live, owner, f"dev:{MONTHLY}:tx-{uuid.uuid4().hex[:10]}").status_code == 200
    back = _get(live, owner, trip["id"])
    assert back.status_code == 200, back.text
    assert back.json() == trip
    assert [row["id"] for row in _mine(live, owner)] == [trip["id"]]
    assert _get(live, friend, trip["id"]).status_code == 200


def _add_raw(live: LiveApp, token: str, itinerary: dict[str, Any]) -> Any:
    return _write(
        live,
        token,
        "post",
        f"/v1/itineraries/{itinerary['id']}/visits",
        itinerary["version"],
        {"location": {"lat": 1, "lng": 1}},
    )


def _photo(live: LiveApp, token: str, purpose: str = "itinerary") -> str:
    media_id = _upload(live, token, jpeg_with_gps(64, 64), purpose=purpose)
    assert _finalize(live, token, media_id).status_code == 202
    return media_id


@pytest.mark.req("ITIN-005", "ITIN-007")
def test_a_visit_keeps_up_to_ten_private_photos(live: LiveApp) -> None:
    owner, _, _ = _premium(live)
    other, _, _ = _premium(live)
    trip = _itinerary(live, owner)
    trip = _add(live, owner, trip, location={"lat": 41.15, "lng": -8.61})
    visit = trip["visits"][0]["id"]
    photos = [_photo(live, owner) for _ in range(11)]

    _problem(_visit(live, owner, trip, visit, photo_ids=photos), 422, "validation_failed")
    trip = _ok(_visit(live, owner, trip, visit, photo_ids=photos[:10]))
    assert [p["id"] for p in trip["visits"][0]["photos"]] == photos[:10]
    # Only my own photos uploaded for an itinerary.
    _problem(
        _visit(live, owner, trip, visit, photo_ids=[_photo(live, owner, "post")]),
        422,
        "validation_failed",
    )
    _problem(
        _visit(live, owner, trip, visit, photo_ids=[_photo(live, other)]), 422, "validation_failed"
    )

    _tick(live)  # processes the uploads
    trip = _get(live, owner, trip["id"]).json()
    ready = trip["visits"][0]["photos"][0]
    assert ready["status"] == "ready"
    assert ready["url_expires_at"] is not None  # private storage, a signed link
    assert "/_dev/storage/private/" in ready["url"]  # never a public object

    # Taking photos off erases them.
    trip = _ok(_visit(live, owner, trip, visit, photo_ids=photos[2:4]))
    assert [p["id"] for p in trip["visits"][0]["photos"]] == photos[2:4]
    assert (
        db_scalar(
            live.db_url,
            "SELECT count(*) FROM media_assets WHERE id = :m",
            m=uuid.UUID(photos[0]),
        )
        == 0
    )
    # A photo belongs to one visit only.
    trip = _add(live, owner, trip, location={"lat": 41.16, "lng": -8.62})
    second = trip["visits"][1]["id"]
    _problem(_visit(live, owner, trip, second, photo_ids=[photos[2]]), 422, "validation_failed")
    # Deleting the visit erases its photos.
    trip = _ok(
        _write(
            live, owner, "delete", f"/v1/itineraries/{trip['id']}/visits/{visit}", trip["version"]
        )
    )
    assert (
        db_scalar(
            live.db_url,
            "SELECT count(*) FROM media_assets WHERE id IN (:a, :b)",
            a=uuid.UUID(photos[2]),
            b=uuid.UUID(photos[3]),
        )
        == 0
    )


@pytest.mark.req("ITIN-005")
def test_companions_are_connections_or_names(live: LiveApp) -> None:
    owner, owner_id, _ = _premium(live)
    friend, friend_id = _user(live)
    _, stranger_id = _user(live)
    _connect(live, friend, owner, owner_id)
    trip = _itinerary(live, owner)
    trip = _add(live, owner, trip, location={"lat": 38.7, "lng": -9.1})
    visit = trip["visits"][0]["id"]

    _problem(
        _visit(live, owner, trip, visit, companions=[{"user_id": stranger_id}]),
        403,
        "connection_required",
    )
    for bad in (
        [{"user_id": owner_id}],  # myself
        [{"user_id": friend_id}, {"user_id": friend_id}],  # twice
        [{"name": "x" * 21}],  # too long
        [{"name": "   "}],
        [{"user_id": friend_id, "name": "Ana"}],  # both
        [{"name": f"Friend {i}"} for i in range(21)],  # too many
    ):
        _problem(_visit(live, owner, trip, visit, companions=bad), 422, "validation_failed")

    trip = _ok(
        _visit(
            live,
            owner,
            trip,
            visit,
            companions=[{"name": " Grandma Rosa "}, {"user_id": friend_id}],
        )
    )
    people = trip["visits"][0]["companions"]
    assert people[0] == {"user": None, "name": "Grandma Rosa"}
    assert people[1]["user"]["id"] == friend_id
    assert people[1]["name"] is None
    trip = _ok(_visit(live, owner, trip, visit, companions=[]))
    assert trip["visits"][0]["companions"] == []


@pytest.mark.req("ITIN-004")
def test_a_planned_trip_can_be_added_to_my_itinerary(live: LiveApp) -> None:
    owner, _, _ = _premium(live)
    other, _, _ = _premium(live)
    _ingest(live, _document())
    belem = _place_id(live, "belem-tower")
    gulbenkian = _place_id(live, "gulbenkian")
    lisbon = _destination(live, "portugal/lisbon")
    planned = live.client.post(
        "/v1/trips",
        headers={**_auth(owner), "Idempotency-Key": str(uuid.uuid4())},
        json={
            "title": "Lisbon long weekend",
            "start_date": "2026-03-04",
            "end_date": "2026-03-06",
            "destination_ids": [lisbon],
        },
    ).json()

    def item(trip: dict[str, Any], day: int, place: str) -> dict[str, Any]:
        added = live.client.post(
            f"/v1/trips/{trip['id']}/days/{trip['days'][day]['id']}/items",
            headers={**_auth(owner), "If-Match": f'"{trip["version"]}"'},
            json={"kind": "activity", "title": "Visit", "place_id": place},
        )
        assert added.status_code == 201, added.text
        body: dict[str, Any] = added.json()
        return body

    planned = item(planned, 0, belem)
    planned = item(planned, 1, belem)  # the same place the next day: one visit
    planned = item(planned, 1, gulbenkian)

    def from_trip(token: str, trip_id: str) -> Any:
        return live.client.post(
            "/v1/itineraries/from-trip",
            headers={**_auth(token), "Idempotency-Key": str(uuid.uuid4())},
            json={"trip_id": trip_id},
        )

    _problem(from_trip(other, planned["id"]), 404, "not_found")
    record = _ok(from_trip(owner, planned["id"]), 201)
    assert (record["title"], record["start_date"], record["end_date"]) == (
        "Lisbon long weekend",
        "2026-03-04",
        "2026-03-06",
    )
    assert (record["source_trip_id"], record["privacy"]) == (planned["id"], "private")
    assert [(v["place"]["id"], v["arrived_on"], v["left_on"]) for v in record["visits"]] == [
        (belem, "2026-03-04", "2026-03-05"),
        (gulbenkian, "2026-03-05", "2026-03-05"),
    ]

    # A trip without places: its destinations.
    bare = live.client.post(
        "/v1/trips",
        headers={**_auth(owner), "Idempotency-Key": str(uuid.uuid4())},
        json={
            "title": "Porto",
            "start_date": "2026-02-01",
            "end_date": "2026-02-02",
            "destination_ids": [lisbon],
        },
    ).json()
    record = _ok(from_trip(owner, bare["id"]), 201)
    assert [(v["destination"]["id"], v["nights"]) for v in record["visits"]] == [(lisbon, 1)]


@pytest.mark.req("ITIN-008", "AUTH-010")
def test_account_deletion_erases_itineraries(live: LiveApp) -> None:
    owner, owner_id, _ = _premium(live)
    friend, friend_id = _user(live)
    _connect(live, friend, owner, owner_id)
    trip = _itinerary(live, owner)
    trip = _add(live, owner, trip, location={"lat": 38.7, "lng": -9.1})
    trip = _ok(
        _visit(live, owner, trip, trip["visits"][0]["id"], companions=[{"user_id": friend_id}])
    )
    # The friend's own itinerary tags the owner.
    friend_premium = _verify(live, friend, f"dev:{MONTHLY}:tx-{uuid.uuid4().hex[:10]}")
    assert friend_premium.status_code == 200
    theirs = _itinerary(live, friend)
    theirs = _add(live, friend, theirs, location={"lat": 41.1, "lng": -8.6})
    _ok(_visit(live, friend, theirs, theirs["visits"][0]["id"], companions=[{"user_id": owner_id}]))

    requested = live.client.post(
        "/v1/users/me/deletion",
        headers={**_auth(owner), "Idempotency-Key": str(uuid.uuid4())},
        json={"confirm": True},
    )
    assert requested.status_code in (200, 202), requested.text
    _tick(live)
    db_scalar(
        live.db_url,
        "UPDATE users SET deletion_requested_at = now() - interval '31 days' "
        "WHERE id = :u RETURNING 1",
        u=uuid.UUID(owner_id),
    )
    db_scalar(
        live.db_url,
        "UPDATE periodic_tasks SET next_run_at = now() - interval '1 second' RETURNING 1",
    )
    _tick(live)
    _tick(live)
    assert (
        db_scalar(
            live.db_url,
            "SELECT count(*) FROM travel_itineraries WHERE owner_id = :u",
            u=uuid.UUID(owner_id),
        )
        == 0
    )
    assert (
        db_scalar(
            live.db_url,
            "SELECT count(*) FROM travel_itinerary_visits WHERE itinerary_id = :i",
            i=uuid.UUID(trip["id"]),
        )
        == 0
    )
    assert (
        db_scalar(
            live.db_url,
            "SELECT count(*) FROM travel_itinerary_people WHERE user_id = :u",
            u=uuid.UUID(owner_id),
        )
        == 0
    )
    # The friend's record stays, without the erased person.
    still = _get(live, friend, theirs["id"])
    assert still.status_code == 200, still.text
    assert still.json()["visits"][0]["companions"] == []


@pytest.mark.req("ITIN-008", "AUTH-011")
def test_the_data_export_includes_itineraries_even_while_locked(live: LiveApp) -> None:
    owner, owner_id, transaction = _premium(live)
    trip = _itinerary(live, owner, title="Azores, summer")
    trip = _add(live, owner, trip, location={"lat": 37.74, "lng": -25.67}, notes="Whale watching")
    trip = _ok(_visit(live, owner, trip, trip["visits"][0]["id"], companions=[{"name": "Tia"}]))
    assert _event(live, owner, transaction, "expired") == "processed"

    assert _request(live, owner).status_code == 202
    _tick(live)
    _tick(live)
    [export] = [r for r in _requests(live, owner)["data"] if r["kind"] == "export"]
    assert export["status"] == "completed", export
    with _archive(live, export["download"]["url"]) as archive:
        itineraries = json.loads(archive.read("travel_itineraries.json"))
        visits = json.loads(archive.read("travel_itinerary_visits.json"))
        people = json.loads(archive.read("travel_itinerary_companions.json"))
    assert [(i["title"], i["owner_id"]) for i in itineraries] == [("Azores, summer", owner_id)]
    assert [v["notes"] for v in visits] == ["Whale watching"]
    assert [p["name"] for p in people] == ["Tia"]


def test_itineraries_answer_feature_disabled_while_the_flag_is_off(
    catalog: str,  # noqa: F811
) -> None:
    for app in _build(catalog, {"itineraries": False}):
        token, _ = _user(app)
        _problem(app.client.get("/v1/itineraries", headers=_auth(token)), 403, "feature_disabled")
