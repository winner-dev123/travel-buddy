"""Destination photos from Wikimedia Commons end to end (DEST-007, ADR-0038): the catalogue's
Wikidata item's own images, with credits, cached, loadable through the API."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.time import FixedClock
from app.main import create_app
from app.modules.destinations.api import PHOTO_CACHE_CONTROL
from app.modules.destinations.photo_cache import PHOTOS_FRESH_FOR
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture

pytestmark = pytest.mark.integration

THUMBS = "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/43/"


def _file(title: str, *, mime: str) -> dict[str, Any]:
    name = title.removeprefix("File:").replace(" ", "_")
    return {
        "title": title,
        "imageinfo": [
            {
                "mime": mime,
                "width": 3000,
                "height": 1800,
                # Commons now serves resized copies from thumb.wikimedia.org.
                "thumburl": f"{THUMBS}{name}/1280px-{name}?utm_source=commons.wikimedia.org",
                "thumbwidth": 1280,
                "thumbheight": 768,
                "url": f"https://upload.wikimedia.org/wikipedia/commons/4/43/{name}",
                "descriptionurl": f"https://commons.wikimedia.org/wiki/{title.replace(' ', '_')}",
                "extmetadata": {
                    "Artist": {"value": "Lacobrigo"},
                    "LicenseShortName": {"value": "CC BY-SA 4.0"},
                },
            }
        ],
    }


class FakeWikimedia:
    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        params = request.url.params
        if request.url.host == "thumb.wikimedia.org":
            return httpx.Response(
                200,
                content=b"PNG:" + request.url.path.encode(),
                headers={"content-type": "image/png"},
            )
        if request.url.host == "www.wikidata.org":
            assert params["entity"] == "Q597"  # Lisbon, from the catalogue
            claims = {
                "P18": [
                    {"mainsnak": {"datavalue": {"value": "Lisboa837.png"}}, "rank": "normal"},
                    {"mainsnak": {"datavalue": {"value": "Logo.svg"}}, "rank": "normal"},
                ],
                "P373": [{"mainsnak": {"datavalue": {"value": "Lisbon"}}}],
            }
            return httpx.Response(200, json={"claims": claims})
        assert request.url.host == "commons.wikimedia.org"
        assert "generator" not in params  # a city's category is mostly unrelated files
        pages = [
            _file("File:Lisboa837.png", mime="image/png"),
            _file("File:Logo.svg", mime="image/svg+xml"),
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
    clear = (
        "WITH p AS (DELETE FROM destination_photos RETURNING 1), "
        "d AS (UPDATE destinations SET photos_checked_at = NULL RETURNING 1) "
        "SELECT (SELECT count(*) FROM p) + (SELECT count(*) FROM d)"
    )
    with TestClient(application, raise_server_exceptions=False) as client:
        db_scalar(catalog, clear)
        yield LiveApp(client=client, clock=clock, db_url=catalog)
        db_scalar(catalog, clear)


def _id(live: LiveApp, slug: str) -> str:
    return str(db_scalar(live.db_url, "SELECT id FROM destinations WHERE slug = :slug", slug=slug))


def test_every_catalogue_destination_knows_its_wikidata_item(app: LiveApp) -> None:
    assert db_scalar(app.db_url, "SELECT count(wikidata_id) FROM destinations") == 44
    assert db_scalar(
        app.db_url, "SELECT wikidata_id FROM destinations WHERE slug = 'cusco-pe'"
    ) == ("Q5582862")


def test_a_destination_shows_its_wikidata_items_own_photo_with_its_credit(
    app: LiveApp, wikimedia: FakeWikimedia
) -> None:
    lisbon = _id(app, "lisbon-pt")
    response = app.client.get(f"/v1/destinations/{lisbon}/photos")
    assert response.status_code == 200, response.text
    body = response.json()
    assert_matches_contract(body, "PlacePhotoList")
    [photo] = body["items"]  # the SVG logo is no photo
    assert photo["url"] == f"{THUMBS}Lisboa837.png/1280px-Lisboa837.png"
    assert photo["thumb_url"] == f"{THUMBS}Lisboa837.png/330px-Lisboa837.png"
    assert photo["attribution"] == {
        "text": "Lacobrigo / Wikimedia Commons",
        "license": "CC BY-SA 4.0",
        "url": "https://commons.wikimedia.org/wiki/File:Lisboa837.png",
    }

    calls = len(wikimedia.calls)
    assert app.client.get(f"/v1/destinations/{lisbon}/photos").json() == body
    assert len(wikimedia.calls) == calls  # cached
    app.clock.set(app.clock.now() + PHOTOS_FRESH_FOR)
    app.client.get(f"/v1/destinations/{lisbon}/photos")
    assert len(wikimedia.calls) > calls

    image = app.client.get(f"/v1/destinations/{lisbon}/photos/0", params={"size": "small"})
    assert image.status_code == 200
    assert image.headers["content-type"] == "image/png"
    assert image.headers["cache-control"] == PHOTO_CACHE_CONTROL
    assert image.content.decode().endswith("/330px-Lisboa837.png")
    # Cards ask for `medium`: the large file, at most 960 px wide (not an image here: as it came).
    medium = app.client.get(f"/v1/destinations/{lisbon}/photos/0", params={"size": "medium"})
    assert medium.status_code == 200
    assert medium.content.decode().endswith("/1280px-Lisboa837.png")
    assert app.client.get(f"/v1/destinations/{lisbon}/photos/1").status_code == 404


def test_destinations_without_a_wikidata_item_or_hidden_have_no_photos(
    app: LiveApp, wikimedia: FakeWikimedia
) -> None:
    lisbon = _id(app, "lisbon-pt")
    db_scalar(
        app.db_url,
        "WITH u AS (UPDATE destinations SET wikidata_id = NULL WHERE slug = 'lisbon-pt' "
        "RETURNING 1) SELECT count(*) FROM u",
    )
    try:
        assert app.client.get(f"/v1/destinations/{lisbon}/photos").json() == {"items": []}
        assert wikimedia.calls == []
    finally:
        db_scalar(
            app.db_url,
            "WITH u AS (UPDATE destinations SET wikidata_id = 'Q597' WHERE slug = 'lisbon-pt' "
            "RETURNING 1) SELECT count(*) FROM u",
        )
    alfama = _id(app, "alfama-lisbon-pt")
    hide = (
        "WITH u AS (UPDATE destinations SET status = :status WHERE slug = 'alfama-lisbon-pt' "
        "RETURNING 1) SELECT count(*) FROM u"
    )
    db_scalar(app.db_url, hide, status="hidden")
    try:
        assert app.client.get(f"/v1/destinations/{alfama}/photos").status_code == 404
    finally:
        db_scalar(app.db_url, hide, status="active")
    missing = "01a28b44-0000-7000-8000-000000000000"
    assert app.client.get(f"/v1/destinations/{missing}/photos").status_code == 404
    assert app.client.get(f"/v1/destinations/{missing}/photos/0").status_code == 404
