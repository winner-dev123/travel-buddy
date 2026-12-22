"""The OpenRouteService adapter of the routing port (GUIDE-003, ADR-0041), against a fake server:
what it sends, how it reads answers and failures, and that it never logs a position."""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

import httpx
import pytest
from pydantic import ValidationError

from app.modules.guides.routing import (
    NoRouteError,
    OpenRouteService,
    RoutingError,
    build_routing_provider,
)
from app.modules.guides.schemas import WalkingRouteRequest

pytestmark = pytest.mark.req("GUIDE-003")

KEY = "ors-test-key-not-real"
POSITION = (38.711234, -9.139876)  # the traveller
PLACE = (38.69156, -9.21597)


def _answer(coordinates: list[list[float]], distance: float, duration: float) -> dict[str, Any]:
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": coordinates},
                "properties": {"summary": {"distance": distance, "duration": duration}},
            }
        ],
    }


def _walk(handler: Any, points: list[tuple[float, float]]) -> Any:
    async def run() -> Any:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            provider = OpenRouteService(
                client, api_key=KEY, base_url="https://api.openrouteservice.org"
            )
            return await provider.walking(points)

    return asyncio.run(run())


def test_a_route_is_asked_for_in_lng_lat_order_with_the_key() -> None:
    seen: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json=_answer(
                [[-9.139876, 38.711234], [-9.2, 38.7], [-9.21597, 38.69156]], 7012.4, 5049.8
            ),
        )

    route = _walk(handle, [POSITION, PLACE])
    [request] = seen
    assert request.method == "POST"
    assert str(request.url) == (
        "https://api.openrouteservice.org/v2/directions/foot-walking/geojson"
    )
    assert request.headers["authorization"] == KEY
    body = json.loads(request.content)
    assert body["coordinates"] == [[-9.139876, 38.711234], [-9.21597, 38.69156]]
    assert body["instructions"] is False
    assert route.coordinates[0] == (-9.139876, 38.711234)
    assert (route.distance_m, route.duration_s) == (7012.4, 5049.8)


@pytest.mark.parametrize("code", [2004, 2009, 2010])
def test_no_walking_route_is_told_apart_from_a_failure(code: int) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"error": {"code": code, "message": "x"}})

    with pytest.raises(NoRouteError):
        _walk(handle, [POSITION, PLACE])


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(500),
        httpx.Response(429, json={"error": "Rate limit exceeded"}),
        httpx.Response(403, json={"error": "Access to this API has been disallowed"}),
        httpx.Response(400, json={"error": {"code": 2003, "message": "bad"}}),
        httpx.Response(200, json={"features": []}),
        httpx.Response(200, content=b"<html>"),
    ],
)
def test_provider_failures_are_routing_errors(
    response: httpx.Response, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    with pytest.raises(RoutingError):
        _walk(lambda request: response, [POSITION, PLACE])
    # The traveller's position is never logged.
    assert "38.71" not in caplog.text
    assert "9.13" not in caplog.text


def test_an_unreachable_provider_is_a_routing_error(caplog: pytest.LogCaptureFixture) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    caplog.set_level(logging.DEBUG)
    with pytest.raises(RoutingError):
        _walk(handle, [POSITION, PLACE])
    assert "38.71" not in caplog.text


def test_no_key_means_no_provider() -> None:
    client = httpx.AsyncClient()
    assert build_routing_provider(client, api_key=None, base_url="https://x.example") is None
    assert build_routing_provider(client, api_key="", base_url="https://x.example") is None
    provider = build_routing_provider(client, api_key=KEY, base_url="https://x.example")
    assert isinstance(provider, OpenRouteService)
    asyncio.run(client.aclose())


def test_only_the_start_may_be_a_position() -> None:
    place = {"place_id": "0190a2b4-0000-7000-8000-000000000001"}
    request = WalkingRouteRequest.model_validate({"from": {"lat": 1, "lng": 2}, "to": place})
    assert request.from_.lat == 1
    with pytest.raises(ValidationError, match="to and via must be places"):
        WalkingRouteRequest.model_validate({"from": place, "to": {"lat": 1, "lng": 2}})
    with pytest.raises(ValidationError, match="to and via must be places"):
        WalkingRouteRequest.model_validate(
            {"from": place, "to": place, "via": [{"lat": 1, "lng": 2}]}
        )
    with pytest.raises(ValidationError, match="not both"):
        WalkingRouteRequest.model_validate({"from": {**place, "lat": 1, "lng": 2}, "to": place})
    with pytest.raises(ValidationError, match="both lat and lng"):
        WalkingRouteRequest.model_validate({"from": {"lat": 1}, "to": place})
