"""Offline map region packs and walking route previews end to end (ADR-0041; OFF-001, OFF-004,
GUIDE-003). The map build is a synthetic PMTiles archive and OpenRouteService a fake server:
nothing here reaches the network."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
from collections.abc import Iterator
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.time import FixedClock
from app.main import create_app
from app.modules.destinations.service import bounding_box
from app.modules.guides import map_regions, pmtiles
from app.modules.guides.packages import build_guide_package, build_map_region_package
from app.modules.guides.seeding import DEFAULT_FILE, load_content, read_document
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_billing import store  # noqa: F401 - dev billing app fixture
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_identity_flows import _auth
from tests.integration.test_offline_packages import _fetch, _license
from tests.integration.test_places import _document, _ingest, _place_id
from tests.integration.test_posts import _destination, _problem, _user
from tests.unit.test_map_regions import Reader, _build, _tile

pytestmark = pytest.mark.integration

JS, CSS = b"/* maplibre */ maplibre();", b".maplibregl-map{}"


def _sri(data: bytes) -> str:
    return "sha384-" + base64.b64encode(hashlib.sha384(data).digest()).decode()


async def _assets(url: str) -> bytes | None:
    if url.endswith(".js"):
        return JS
    if url.endswith(".css"):
        return CSS
    return b"glyphs " + url.encode() if url.endswith(".pbf") else None


@pytest.fixture(autouse=True)
def _fresh(store: LiveApp, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:  # noqa: F811
    monkeypatch.setattr(
        map_regions,
        "RENDERER_FILES",
        (
            ("maplibre-gl.js", "https://cdn.example/m.js", _sri(JS), "application/javascript"),
            ("maplibre-gl.css", "https://cdn.example/m.css", _sri(CSS), "text/css"),
        ),
    )
    clear = (
        "WITH l AS (DELETE FROM offline_package_licenses RETURNING 1), "
        "o AS (DELETE FROM offline_packages RETURNING 1), "
        "g AS (DELETE FROM destination_guides RETURNING 1), "
        "p AS (DELETE FROM places RETURNING 1) "
        "SELECT (SELECT count(*) FROM l) + (SELECT count(*) FROM o) + (SELECT count(*) FROM p) "
        "+ count(*) FROM g"
    )
    db_scalar(store.db_url, clear)
    yield
    db_scalar(store.db_url, clear)


def _build_map(live: LiveApp, build: bytes, **options: Any) -> Any:
    storage = live.client.app.state.media_storage  # type: ignore[attr-defined]

    async def run() -> Any:
        engine = create_async_engine(live.db_url)
        try:
            async with async_sessionmaker(engine)() as session, session.begin():
                destination = await session.scalar(
                    text("SELECT id FROM destinations WHERE slug = :s"), {"s": "lisbon-pt"}
                )
                box = await bounding_box(session, destination)
                package = await build_map_region_package(
                    session,
                    storage,
                    destination_id=destination,
                    now=live.clock.now(),
                    read_build=Reader(build),
                    build_name="20261222.pmtiles",
                    fetch=_assets,
                    glyphs_url=map_regions.DEFAULT_GLYPHS_URL,
                    max_zoom=15,
                    **options,
                )
                if package is None:
                    return None, box
                return SimpleNamespace(
                    id=package.id,
                    kind=package.kind,
                    locale=package.locale,
                    tier=package.tier,
                    content_license=package.content_license,
                    files=list(package.files),
                ), box
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _build_guides(live: LiveApp) -> None:
    storage = live.client.app.state.media_storage  # type: ignore[attr-defined]

    async def run() -> None:
        engine = create_async_engine(live.db_url)
        try:
            async with async_sessionmaker(engine)() as session, session.begin():
                await load_content(session, read_document(DEFAULT_FILE), live.clock.now())
                destination = await session.scalar(
                    text("SELECT id FROM destinations WHERE slug = :s"), {"s": "lisbon-pt"}
                )
                await build_guide_package(
                    session, storage, destination_id=destination, locale="en", now=live.clock.now()
                )
        finally:
            await engine.dispose()

    asyncio.run(run())


@pytest.mark.req("OFF-001", "OFF-004", "GUIDE-001")
def test_a_map_region_pack_is_built_licensed_and_downloaded(store: LiveApp) -> None:  # noqa: F811
    build = _build(12)
    package, box = _build_map(store, build)
    assert package is not None
    west, south, east, north = box
    assert west < -9.13 < east  # around Lisbon
    assert south < 38.72 < north
    assert (package.kind, package.locale, package.tier) == ("map_region", "mul", "free")
    assert package.content_license == "ODbL-1.0"
    names = [entry["path"] for entry in package.files]
    assert names[:3] == ["index.json", "style-dark.json", "style-light.json"]
    assert {"maplibre-gl.js", "maplibre-gl.css", "region.pmtiles.000"} <= set(names)
    assert "glyphs-noto-sans-regular-0-255.pbf" in names

    # Unchanged inputs keep the published version.
    again, _ = _build_map(store, build)
    assert again.id == package.id

    token, _ = _user(store)
    listed = store.client.get(
        f"/v1/destinations/{_destination(store, 'portugal/lisbon')}/offline-packages",
        headers=_auth(token),
    ).json()["data"]
    [summary] = [p for p in listed if p["kind"] == "map_region"]
    assert_matches_contract(summary, "OfflinePackageSummary")
    assert summary["entitled"] is True

    licensed = _license(store, token, summary["id"])
    assert licensed.status_code == 201, licensed.text
    body = licensed.json()
    assert_matches_contract(body, "OfflinePackageLicense")
    manifest = body["manifest"]
    assert manifest["kind"] == "map_region"
    files = {entry["path"]: entry for entry in manifest["files"]}

    def download(name: str) -> bytes:
        response = _fetch(store, body["download"]["base_url"], name)
        assert response.status_code == 200, response.text
        assert hashlib.sha256(response.content).hexdigest() == files[name]["sha256"]
        return bytes(response.content)

    index = json.loads(download("index.json"))
    assert index["attribution"] == "Protomaps © OpenStreetMap contributors"
    assert index["renderer"]["script"] == "maplibre-gl.js"
    assert index["styles"] == {"dark": "style-dark.json", "light": "style-light.json"}
    assert index["source"] == {
        "name": "Protomaps basemap",
        "build": "20261222.pmtiles",
        "version": "4.15.2",
    }
    assert index["max_zoom"] == 12
    archive = b"".join(download(name) for name in index["archive"]["parts"])
    assert len(archive) == index["archive"]["bytes"]
    x0, y0, _, _ = pmtiles.tile_range(pmtiles.BBox(*index["bbox"]), 12)
    assert pmtiles.read_tile(archive, 12, x0, y0) == _tile(12, x0, y0)
    style = json.loads(download("style-dark.json"))
    assert style["sources"]["protomaps"]["url"] == "pmtiles://region"
    assert download("maplibre-gl.js") == JS

    # Map packs count against the offline allowance like guide packs (free: one).
    _build_guides(store)
    guide = next(
        p
        for p in store.client.get(
            f"/v1/destinations/{_destination(store, 'portugal/lisbon')}/offline-packages",
            headers=_auth(token),
        ).json()["data"]
        if p["kind"] == "guide"
    )
    _problem(_license(store, token, guide["id"]), 409, "quota_exceeded")


def test_countries_need_an_explicit_box(store: LiveApp) -> None:  # noqa: F811
    async def run() -> Any:
        engine = create_async_engine(store.db_url)
        try:
            async with async_sessionmaker(engine)() as session:
                country = await session.scalar(
                    text("SELECT id FROM destinations WHERE kind = 'country' LIMIT 1")
                )
                return await bounding_box(session, country)
        finally:
            await engine.dispose()

    assert asyncio.run(run()) is None


# ─────────────────────────────── walking routes ───────────────────────────────


class FakeOrs:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.status = 200

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.openrouteservice.org"
        body = json.loads(request.content)
        self.calls.append(body)
        if self.status == 404:
            return httpx.Response(404, json={"error": {"code": 2010, "message": "no point"}})
        if self.status != 200:
            return httpx.Response(self.status)
        line = body["coordinates"]
        return httpx.Response(
            200,
            json={
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "geometry": {"type": "LineString", "coordinates": line},
                        "properties": {"summary": {"distance": 1234.56, "duration": 987.6}},
                    }
                ],
            },
        )


@pytest.fixture
def ors() -> FakeOrs:
    return FakeOrs()


def _app(catalog_url: str, transport: httpx.MockTransport, **settings: Any) -> TestClient:
    async def ok() -> bool:
        return True

    return TestClient(
        create_app(
            make_settings(database_url=catalog_url, dev_idp_enabled=True, **settings),
            identity_settings=make_identity_settings(),
            readiness_checks={"db": ok},
            clock=FixedClock(datetime.now(tz=UTC).replace(microsecond=0)),
            http_transport=transport,
        ),
        raise_server_exceptions=False,
    )


@pytest.fixture
def routes(store: LiveApp, ors: FakeOrs) -> Iterator[LiveApp]:  # noqa: F811
    client = _app(
        store.db_url, httpx.MockTransport(ors.handle), ors_api_key=SecretStr("ors-test-key")
    )
    with client:
        yield LiveApp(client=client, clock=store.clock, db_url=store.db_url)


def _places(live: LiveApp) -> tuple[str, str, str]:
    _ingest(live, _document())
    return (
        _place_id(live, "belem-tower"),
        _place_id(live, "gulbenkian"),
        _place_id(live, "time-out-market"),
    )


def _config(client: TestClient) -> Any:
    return client.get("/v1/client-config", params={"platform": "ios", "app_version": "1.0.0"})


@pytest.mark.req("GUIDE-003")
def test_walking_routes_from_the_traveller_and_along_a_day(routes: LiveApp, ors: FakeOrs) -> None:
    config = _config(routes.client).json()
    assert_matches_contract(config, "ClientConfig")
    assert config["walking_routes"] is True
    belem, gulbenkian, market = _places(routes)
    token, _ = _user(routes)

    here = {"lat": 38.7101, "lng": -9.1402}
    response = routes.client.post(
        "/v1/routes/walking",
        headers=_auth(token),
        json={"from": here, "to": {"place_id": belem}},
    )
    assert response.status_code == 200, response.text
    route = response.json()
    assert_matches_contract(route, "WalkingRoute")
    assert (route["distance_m"], route["duration_s"]) == (1235, 988)
    assert route["profile"] == "foot-walking"
    assert "openrouteservice" in route["attribution"]
    # The provider got the traveller's position and the place's public coordinates, lng first.
    assert ors.calls[-1]["coordinates"][0] == [-9.1402, 38.7101]
    assert route["geometry"]["coordinates"][0] == [-9.1402, 38.7101]

    # A route from the traveller's position is never reused.
    routes.client.post(
        "/v1/routes/walking", headers=_auth(token), json={"from": here, "to": {"place_id": belem}}
    )
    assert len(ors.calls) == 2

    # A day's stops: places only, cached for everyone.
    day = {
        "from": {"place_id": belem},
        "via": [{"place_id": gulbenkian}],
        "to": {"place_id": market},
    }
    first = routes.client.post("/v1/routes/walking", headers=_auth(token), json=day)
    assert first.status_code == 200, first.text
    assert len(ors.calls[-1]["coordinates"]) == 3
    other, _ = _user(routes)
    assert routes.client.post("/v1/routes/walking", headers=_auth(other), json=day).json() == (
        first.json()
    )
    assert len(ors.calls) == 3


@pytest.mark.req("GUIDE-003")
def test_walking_route_errors(routes: LiveApp, ors: FakeOrs) -> None:
    belem, _, _ = _places(routes)
    token, _ = _user(routes)

    def post(body: dict[str, Any], *, auth: bool = True) -> Any:
        return routes.client.post(
            "/v1/routes/walking", headers=_auth(token) if auth else {}, json=body
        )

    to = {"place_id": belem}
    assert post({"from": {"lat": 38.7, "lng": -9.1}, "to": to}, auth=False).status_code == 401
    # Only the start may be a position.
    _problem(post({"from": to, "to": {"lat": 38.7, "lng": -9.1}}), 422, "validation_failed")
    _problem(
        post({"from": to, "to": {"place_id": "0190a2b4-0000-7000-8000-000000000001"}}),
        404,
        "not_found",
    )
    # Too far to walk: refused before the provider is asked.
    _problem(post({"from": {"lat": 41.15, "lng": -8.61}, "to": to}), 422, "route_not_found")
    assert ors.calls == []
    ors.status = 404
    _problem(post({"from": {"lat": 38.70, "lng": -9.14}, "to": to}), 422, "route_not_found")
    ors.status = 502
    _problem(post({"from": {"lat": 38.70, "lng": -9.14}, "to": to}), 503, "routing_unavailable")


@pytest.mark.req("GUIDE-003")
def test_without_a_key_routes_are_unavailable(store: LiveApp) -> None:  # noqa: F811
    assert _config(store.client).json()["walking_routes"] is False
    _ingest(store, _document())
    token, _ = _user(store)
    response = store.client.post(
        "/v1/routes/walking",
        headers=_auth(token),
        json={
            "from": {"lat": 38.7101, "lng": -9.1402},
            "to": {"place_id": _place_id(store, "belem-tower")},
        },
    )
    _problem(response, 503, "routing_unavailable")
