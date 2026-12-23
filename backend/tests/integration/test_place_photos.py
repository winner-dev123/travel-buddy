"""Place photos from Wikimedia Commons end to end (DEST-003, DEST-007): read on first view with
credits, cached, served from the cache while Commons is down, retried later."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.time import FixedClock
from app.main import create_app
from app.modules.destinations.api import PHOTO_CACHE_CONTROL
from app.modules.destinations.photo_cache import PHOTOS_FRESH_FOR, PHOTOS_RETRY_AFTER
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_places import _document, _ingest, _place_id

pytestmark = pytest.mark.integration

UPLOAD = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/"


def _file(
    title: str, *, mime: str = "image/jpeg", license_name: str = "CC BY-SA 4.0"
) -> dict[str, Any]:
    name = title.removeprefix("File:").replace(" ", "_")
    return {
        "title": title,
        "imageinfo": [
            {
                "mime": mime,
                "width": 4000,
                "height": 3000,
                "thumburl": f"{UPLOAD}{name}/1280px-{name}?utm_source=commons.wikimedia.org",
                "thumbwidth": 1280,
                "thumbheight": 960,
                "url": f"https://upload.wikimedia.org/wikipedia/commons/a/ab/{name}",
                "descriptionurl": f"https://commons.wikimedia.org/wiki/{title.replace(' ', '_')}",
                "extmetadata": {
                    "Artist": {
                        "value": "<a href='//commons.wikimedia.org/wiki/User:G'>GualdimG</a>"
                    },
                    "LicenseShortName": {"value": license_name},
                    "ImageDescription": {"value": "Palácio da Bemposta"},
                },
            }
        ],
    }


class FakeWikimedia:
    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.down = False

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        if self.down:
            return httpx.Response(503)
        params = request.url.params
        if request.url.host == "upload.wikimedia.org":
            return httpx.Response(
                200,
                content=b"JPEG:" + request.url.path.encode(),
                headers={"content-type": "image/jpeg"},
            )
        if request.url.host == "www.wikidata.org":
            assert params["entity"] == "Q4885138"
            claims = {
                "P18": [
                    {"mainsnak": {"datavalue": {"value": "Bemposta 02.jpg"}}, "rank": "normal"}
                ],
                "P373": [{"mainsnak": {"datavalue": {"value": "Palácio da Bemposta"}}}],
            }
            return httpx.Response(200, json={"claims": claims})
        assert request.url.host == "commons.wikimedia.org"
        if "titles" in params:
            return httpx.Response(200, json={"query": {"pages": [_file("File:Bemposta 02.jpg")]}})
        assert params["gcmtitle"] == "Category:Palácio da Bemposta"
        pages = [
            _file("File:Bemposta 01.jpg"),
            _file("File:Bemposta 02.jpg"),  # the item's image again
            _file("File:Brasão.png", mime="image/png"),  # a coat of arms
            _file("File:Bemposta 03.jpg", license_name="Fair use"),
        ]
        return httpx.Response(200, json={"query": {"pages": pages}})


@pytest.fixture
def wikimedia() -> FakeWikimedia:
    return FakeWikimedia()


@pytest.fixture
def app(catalog: str, wikimedia: FakeWikimedia) -> Iterator[LiveApp]:  # noqa: F811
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
        http_transport=httpx.MockTransport(wikimedia.handle),
    )
    clear = "WITH p AS (DELETE FROM places RETURNING 1) SELECT count(*) FROM p"
    with TestClient(application, raise_server_exceptions=False) as client:
        db_scalar(catalog, clear)
        yield LiveApp(client=client, clock=clock, db_url=catalog)
        db_scalar(catalog, clear)


def _palace(live: LiveApp, **attributes: Any) -> str:
    document = _document()
    document["places"] = [
        {
            "id": "bemposta",
            "name": "Palácio da Bemposta",
            "category": "attraction",
            "lat": 38.7235,
            "lng": -9.1382,
            "attributes": attributes,
        }
    ]
    _ingest(live, document)
    return _place_id(live, "bemposta")


def test_photos_are_read_once_with_their_credits_and_cached(
    app: LiveApp, wikimedia: FakeWikimedia
) -> None:
    place_id = _palace(app, wikidata="Q4885138")

    response = app.client.get(f"/v1/places/{place_id}/photos")
    assert response.status_code == 200, response.text
    body = response.json()
    assert_matches_contract(body, "PlacePhotoList")
    # The item's image first, then the category's other free photographs, once each.
    assert [p["attribution"]["url"] for p in body["items"]] == [
        "https://commons.wikimedia.org/wiki/File:Bemposta_02.jpg",
        "https://commons.wikimedia.org/wiki/File:Bemposta_01.jpg",
    ]
    first = body["items"][0]
    assert first["attribution"]["text"] == "GualdimG / Wikimedia Commons"
    assert first["attribution"]["license"] == "CC BY-SA 4.0"
    assert first["url"] == f"{UPLOAD}Bemposta_02.jpg/1280px-Bemposta_02.jpg"
    assert first["thumb_url"].endswith("/330px-Bemposta_02.jpg")
    assert first["description"] == "Palácio da Bemposta"
    # Wikimedia is told who is asking.
    assert "(https://example.org/travel-buddy)" in wikimedia.calls[0].headers["user-agent"]

    calls = len(wikimedia.calls)
    assert app.client.get(f"/v1/places/{place_id}/photos").json() == body
    assert len(wikimedia.calls) == calls  # cached

    # A month later they are read again.
    app.clock.set(app.clock.now() + PHOTOS_FRESH_FOR)
    assert app.client.get(f"/v1/places/{place_id}/photos").json() == body
    assert len(wikimedia.calls) > calls


def test_the_cache_is_served_while_commons_is_down_and_retried_later(
    app: LiveApp, wikimedia: FakeWikimedia
) -> None:
    place_id = _palace(app, wikidata="Q4885138")
    body = app.client.get(f"/v1/places/{place_id}/photos").json()
    assert len(body["items"]) == 2

    wikimedia.down = True
    app.clock.set(app.clock.now() + PHOTOS_FRESH_FOR)
    assert app.client.get(f"/v1/places/{place_id}/photos").json() == body
    calls = len(wikimedia.calls)
    assert app.client.get(f"/v1/places/{place_id}/photos").json() == body
    assert len(wikimedia.calls) == calls  # no retry on every view

    wikimedia.down = False
    app.clock.set(app.clock.now() + PHOTOS_RETRY_AFTER + timedelta(seconds=1))
    assert app.client.get(f"/v1/places/{place_id}/photos").json() == body
    assert len(wikimedia.calls) > calls


def test_places_without_a_wikidata_item_have_no_photos(
    app: LiveApp, wikimedia: FakeWikimedia
) -> None:
    place_id = _palace(app)
    assert app.client.get(f"/v1/places/{place_id}/photos").json() == {"items": []}
    assert wikimedia.calls == []
    missing = "01a28b44-0000-7000-8000-000000000000"
    assert app.client.get(f"/v1/places/{missing}/photos").status_code == 404


def test_photos_go_with_their_place(app: LiveApp) -> None:
    place_id = _palace(app, wikidata="Q4885138")
    app.client.get(f"/v1/places/{place_id}/photos")
    assert db_scalar(app.db_url, "SELECT count(*) FROM place_photos") == 2
    db_scalar(app.db_url, "WITH p AS (DELETE FROM places RETURNING 1) SELECT count(*) FROM p")
    assert db_scalar(app.db_url, "SELECT count(*) FROM place_photos") == 0


def test_photos_can_be_loaded_through_the_api(app: LiveApp, wikimedia: FakeWikimedia) -> None:
    place_id = _palace(app, wikidata="Q4885138")
    items = app.client.get(f"/v1/places/{place_id}/photos").json()["items"]

    large = app.client.get(f"/v1/places/{place_id}/photos/1")
    assert large.status_code == 200
    assert large.headers["content-type"] == "image/jpeg"
    assert large.headers["cache-control"] == PHOTO_CACHE_CONTROL
    assert large.content.decode().endswith("/1280px-Bemposta_01.jpg")
    assert items[1]["url"].endswith(large.content.decode().removeprefix("JPEG:"))
    small = app.client.get(f"/v1/places/{place_id}/photos/0", params={"size": "small"})
    assert small.content.decode().endswith("/330px-Bemposta_02.jpg")
    # Fetched with the server's name, not the traveller's.
    assert "example.org/travel-buddy" in wikimedia.calls[-1].headers["user-agent"]

    assert app.client.get(f"/v1/places/{place_id}/photos/2").status_code == 404
    assert app.client.get(f"/v1/places/{place_id}/photos/50").status_code == 422
    wikimedia.down = True
    assert app.client.get(f"/v1/places/{place_id}/photos/0").status_code == 503
