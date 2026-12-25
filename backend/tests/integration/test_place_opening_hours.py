"""Place opening hours from OpenStreetMap end to end (DEST-003): found by the place's Wikidata
item on first view (QLever, then Overpass), shown as published with their source, cached two
weeks, the cache served while OpenStreetMap can't be read.

Most tests run with QLever down, so they go through the Overpass fallback; the first test has
QLever answering."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.time import FixedClock
from app.main import create_app
from app.modules.destinations.hours_cache import HOURS_FRESH_FOR
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_places import _document, _ingest, _place_id

pytestmark = pytest.mark.integration


class FakeOverpass:
    def __init__(self) -> None:
        self.queries: list[str] = []
        self.down = False
        self.elements: list[dict[str, Any]] = [
            {"type": "way", "id": 7, "tags": {"name": "Other building", "wikidata": "Q4885138"}},
            {
                "type": "node",
                "id": 3856298289,
                "tags": {
                    "name": "Palácio da Bemposta",
                    "wikidata": "Q4885138",
                    "opening_hours": "Mo off; Tu-Su 10:00-18:00; PH off",
                    "website": "https://example.org/palace",
                    "phone": "+351 21 000 0000",
                },
            },
        ]

        self.qlever_down = True
        self.qlever_queries: list[str] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert "example.org/travel-buddy" in request.headers["user-agent"]
        if request.url.host == "qlever.dev":
            self.qlever_queries.append(request.url.params["query"])
            if self.qlever_down:
                return httpx.Response(503)
            bindings = [
                {
                    "osm": {"value": f"https://www.openstreetmap.org/{e['type']}/{e['id']}"},
                    **{
                        key.replace(":", "_"): {"type": "literal", "value": value}
                        for key, value in e["tags"].items()
                        if key in ("opening_hours", "website", "phone")
                    },
                }
                for e in self.elements
            ]
            return httpx.Response(200, json={"results": {"bindings": bindings}})
        assert request.url.host == "overpass-api.de"
        query = parse_qs(request.content.decode())["data"][0]
        self.queries.append(query)
        if self.down:
            return httpx.Response(504)
        return httpx.Response(200, json={"elements": self.elements})


@pytest.fixture
def overpass() -> FakeOverpass:
    return FakeOverpass()


@pytest.fixture
def app(catalog: str, overpass: FakeOverpass) -> Iterator[LiveApp]:  # noqa: F811
    async def ok() -> bool:
        return True

    clock = FixedClock(datetime.now(tz=UTC).replace(microsecond=0))
    application = create_app(
        make_settings(
            database_url=catalog,
            dev_idp_enabled=True,
            cron_secret=SecretStr("c" * 32),
            wikimedia_contact="https://example.org/travel-buddy",
        ),
        identity_settings=make_identity_settings(),
        readiness_checks={"db": ok},
        clock=clock,
        http_transport=httpx.MockTransport(overpass.handle),
    )
    clear = "WITH p AS (DELETE FROM places RETURNING 1) SELECT count(*) FROM p"
    with TestClient(application, raise_server_exceptions=False) as client:
        db_scalar(catalog, clear)
        yield LiveApp(client=client, clock=clock, db_url=catalog)
        db_scalar(catalog, clear)


def _palace(
    live: LiveApp, *, provider: str = "test-catalog", key: str = "bemposta", **attributes: Any
) -> str:
    document = _document(provider=provider)
    document["places"] = [
        {
            "id": key,
            "name": "Palácio da Bemposta",
            "category": "attraction",
            "lat": 38.7235,
            "lng": -9.1382,
            "attributes": attributes,
        }
    ]
    _ingest(live, document)
    return _place_id(live, key)


def _advance(live: LiveApp, by: timedelta) -> None:
    assert isinstance(live.clock, FixedClock)
    live.clock.set(live.clock.now() + by)


def _hours(live: LiveApp, place_id: str) -> dict[str, Any]:
    response = live.client.get(f"/v1/places/{place_id}/opening-hours")
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def test_qlever_finds_the_element_by_its_wikidata_item(
    app: LiveApp, overpass: FakeOverpass
) -> None:
    overpass.qlever_down = False
    place_id = _palace(app, wikidata="Q4885138")

    body = _hours(app, place_id)

    [query] = overpass.qlever_queries
    assert 'osmkey:wikidata "Q4885138"' in query
    assert overpass.queries == []  # Overpass only when QLever can't be read
    assert body["opening_hours"] == "Mo off; Tu-Su 10:00-18:00; PH off"
    assert body["website"] == "https://example.org/palace"
    assert body["attribution"]["text"] == "© OpenStreetMap contributors"


def test_hours_are_read_once_from_openstreetmap_with_their_source(
    app: LiveApp, overpass: FakeOverpass
) -> None:
    place_id = _palace(app, wikidata="Q4885138")

    response = app.client.get(f"/v1/places/{place_id}/opening-hours")
    assert response.status_code == 200
    body = response.json()
    assert_matches_contract(body, "PlaceOpeningHours")
    [query] = overpass.queries
    assert 'nwr["wikidata"="Q4885138"](around:1000,38.723500,-9.138200)' in query
    # The element with published hours wins over the other one with the same item.
    assert body["opening_hours"] == "Mo off; Tu-Su 10:00-18:00; PH off"
    assert body["week"][0] == {"day": "mo", "intervals": []}
    assert body["week"][1] == {"day": "tu", "intervals": [{"opens": "10:00", "closes": "18:00"}]}
    assert [day["day"] for day in body["week"]] == ["mo", "tu", "we", "th", "fr", "sa", "su"]
    assert body["holidays_vary"] is True
    assert body["time_zone"] == "Europe/Lisbon"
    assert body["website"] == "https://example.org/palace"
    assert body["phone"] == "+351 21 000 0000"
    assert body["attribution"]["text"] == "© OpenStreetMap contributors"
    assert body["attribution"]["license"] == "ODbL-1.0"
    assert datetime.fromisoformat(body["checked_at"]) == app.clock.now()

    # Cached: the next views don't ask again until two weeks have passed.
    _advance(app, HOURS_FRESH_FOR - timedelta(minutes=1))
    assert _hours(app, place_id) == body
    assert len(overpass.queries) == 1
    _advance(app, timedelta(minutes=2))
    overpass.elements[1]["tags"]["opening_hours"] = "Tu-Su 09:00-17:00"
    assert _hours(app, place_id)["opening_hours"] == "Tu-Su 09:00-17:00"
    assert len(overpass.queries) == 2


def test_no_hours_on_openstreetmap_is_cached_too(app: LiveApp, overpass: FakeOverpass) -> None:
    overpass.elements = []
    place_id = _palace(app, wikidata="Q4885138")

    body = _hours(app, place_id)

    assert body["opening_hours"] is None
    assert body["week"] is None
    assert body["website"] is None
    assert body["attribution"] is None
    assert body["checked_at"] is not None
    assert _hours(app, place_id) == body
    assert len(overpass.queries) == 1


def test_while_overpass_is_down_nothing_is_stored_and_the_next_view_tries_again(
    app: LiveApp, overpass: FakeOverpass
) -> None:
    place_id = _palace(app, wikidata="Q4885138")
    overpass.down = True

    body = _hours(app, place_id)
    assert body["opening_hours"] is None
    assert body["checked_at"] is None

    overpass.down = False
    assert _hours(app, place_id)["opening_hours"] == "Mo off; Tu-Su 10:00-18:00; PH off"
    assert len(overpass.queries) == 2

    # Later, with OSM down again after the two weeks, the cached hours are still served.
    _advance(app, HOURS_FRESH_FOR + timedelta(days=1))
    overpass.down = True
    assert _hours(app, place_id)["opening_hours"] == "Mo off; Tu-Su 10:00-18:00; PH off"


def test_hours_the_week_cannot_show_are_given_as_published(
    app: LiveApp, overpass: FakeOverpass
) -> None:
    overpass.elements[1]["tags"]["opening_hours"] = "Apr-Oct Tu-Su 10:00-18:00"
    place_id = _palace(app, wikidata="Q4885138")

    body = _hours(app, place_id)

    assert body["opening_hours"] == "Apr-Oct Tu-Su 10:00-18:00"
    assert body["week"] is None


def test_places_without_a_wikidata_item_or_read_from_osm_need_no_lookup(
    app: LiveApp, overpass: FakeOverpass
) -> None:
    place_id = _palace(app)
    assert _hours(app, place_id)["opening_hours"] is None

    osm_place = _palace(
        app, provider="osm", key="node/1", opening_hours="Mo-Fr 09:00-17:00", wikidata="Q1"
    )
    body = _hours(app, osm_place)
    assert body["opening_hours"] == "Mo-Fr 09:00-17:00"
    assert body["week"][4] == {"day": "fr", "intervals": [{"opens": "09:00", "closes": "17:00"}]}
    assert body["attribution"]["text"] == "© OpenStreetMap contributors"
    assert overpass.queries == []

    missing = "0193a7f0-0000-7000-8000-000000000000"
    assert app.client.get(f"/v1/places/{missing}/opening-hours").status_code == 404
