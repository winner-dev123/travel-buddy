"""Conditional GETs and the edge-cache headers (app/core/http_cache.py)."""

from __future__ import annotations

from fastapi import Depends, FastAPI, Response
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.testclient import TestClient

from app.core.http_cache import (
    EDGE_CACHE_CONTROL,
    VERSION_TAGGED_CACHE_CONTROL,
    ConditionalGetMiddleware,
    body_etag,
    edge_cached,
)


def _client() -> TestClient:
    app = FastAPI()
    app.add_middleware(ConditionalGetMiddleware)
    state = {"n": 1}

    @app.get("/inbox")
    def inbox() -> dict[str, int]:
        return {"unread": state["n"]}

    @app.post("/inbox")
    def bump() -> dict[str, int]:
        state["n"] += 1
        return {"unread": state["n"]}

    @app.get("/versioned")
    def versioned() -> JSONResponse:
        return JSONResponse({"v": 3}, headers={"ETag": '"3"'})

    @app.get("/secret")
    def secret() -> JSONResponse:
        return JSONResponse({"token": "x"}, headers={"Cache-Control": "no-store"})

    @app.get("/text")
    def text() -> PlainTextResponse:
        return PlainTextResponse("hello")

    @app.get("/missing")
    def missing() -> JSONResponse:
        return JSONResponse({"code": "not_found"}, status_code=404)

    @app.get("/catalogue", dependencies=[Depends(edge_cached)])
    def catalogue(response: Response) -> dict[str, str]:
        return {"name": "Lisbon"}

    return TestClient(app)


def test_an_unchanged_json_get_answers_304_without_a_body() -> None:
    client = _client()
    first = client.get("/inbox")
    etag = first.headers["etag"]
    assert etag == body_etag(first.content)
    assert etag.startswith('W/"')

    again = client.get("/inbox", headers={"If-None-Match": etag})
    assert again.status_code == 304
    assert again.content == b""
    assert again.headers["etag"] == etag
    assert "content-type" not in again.headers

    # Strong and listed forms match too (weak comparison).
    assert client.get("/inbox", headers={"If-None-Match": f'"x", {etag[2:]}'}).status_code == 304


def test_a_changed_body_is_sent_again_with_its_new_tag() -> None:
    client = _client()
    etag = client.get("/inbox").headers["etag"]
    client.post("/inbox")
    changed = client.get("/inbox", headers={"If-None-Match": etag})
    assert changed.status_code == 200
    assert changed.json() == {"unread": 2}
    assert changed.headers["etag"] != etag


def test_responses_that_must_not_be_tagged_are_left_alone() -> None:
    client = _client()
    assert client.get("/versioned").headers["etag"] == '"3"'
    assert client.get("/versioned", headers={"If-None-Match": '"3"'}).status_code == 200
    assert "etag" not in client.get("/secret").headers
    assert "etag" not in client.get("/text").headers
    assert "etag" not in client.get("/missing").headers
    assert "etag" not in client.post("/inbox").headers


def test_a_version_tagged_answer_is_never_kept_by_an_http_cache() -> None:
    # A version tag doesn't change with the viewer's role or new fields, so a cache that
    # revalidated with it (the phone's HTTP cache, the CDN) would keep an outdated copy.
    client = _client()
    response = client.get("/versioned")
    assert response.headers["cache-control"] == VERSION_TAGGED_CACHE_CONTROL
    assert "no-store" in VERSION_TAGGED_CACHE_CONTROL
    assert "private" in VERSION_TAGGED_CACHE_CONTROL
    # Body ETags keep their own rules; no-store answers keep theirs.
    assert "cache-control" not in client.get("/inbox").headers
    assert client.get("/secret").headers["cache-control"] == "no-store"


def test_the_catalogue_may_be_cached_at_the_edge_per_language() -> None:
    response = _client().get("/catalogue")
    assert response.headers["cache-control"] == EDGE_CACHE_CONTROL
    assert "s-maxage" in EDGE_CACHE_CONTROL
    assert response.headers["vary"] == "Accept-Language"
