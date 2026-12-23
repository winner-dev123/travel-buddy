"""HTTP caching that saves the apps round trips and bytes.

* :func:`edge_cached`: a route whose answer is the same for every caller (the destination and place
  catalogue) may be kept by the CDN in front of the API for a few minutes, so travellers far from
  the API's region are answered from a nearby edge. Only requests without ``Authorization`` are
  served from it (the CDN's rule), which is why the apps ask for the catalogue anonymously.
* :class:`ConditionalGetMiddleware`: a successful JSON ``GET`` carries a weak ``ETag`` computed from
  its body; a client that sends it back in ``If-None-Match`` gets ``304 Not Modified`` without the
  body. Polling an unchanged inbox or chat then costs a few hundred bytes instead of the page.
  A response that already carries an ``ETag`` has a *version* tag (for ``If-Match``), which says
  nothing about the rest of the body: a group's version stays the same when the viewer's role or
  the API's fields change. Such responses are marked ``private, no-store`` so no HTTP cache (the
  phone's, the CDN's) revalidates them with the version and keeps an outdated copy.
"""

from __future__ import annotations

import hashlib
from typing import Final

from fastapi import Response
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Fresh for 5 minutes at the edge (and served while it is refreshed for an hour after that); a
# minute on the device. Staff edits to the catalogue show within about five minutes.
EDGE_CACHE_CONTROL: Final = "public, max-age=60, s-maxage=300, stale-while-revalidate=3600"

# Bodies larger than this are sent as they are, without an ETag.
_MAX_BODY: Final = 2 * 1024 * 1024
# For responses tagged with a version (see the module docstring).
VERSION_TAGGED_CACHE_CONTROL: Final = "private, no-store"
# Kept on a 304: what RFC 9110 §15.4.5 asks for, plus this API's own headers.
_DROPPED_ON_304: Final = frozenset({"content-length", "content-type", "content-encoding"})


def edge_cached(response: Response) -> None:
    """Route dependency: the answer may be cached by the CDN, once per language."""
    response.headers["Cache-Control"] = EDGE_CACHE_CONTROL
    response.headers["Vary"] = "Accept-Language"


def body_etag(body: bytes) -> str:
    return f'W/"{hashlib.blake2b(body, digest_size=12).hexdigest()}"'


def _matches(if_none_match: str, etag: str) -> bool:
    """Weak comparison (RFC 9110 §13.1.2): ``W/`` prefixes are ignored."""
    wanted = etag.removeprefix("W/")
    for candidate in if_none_match.split(","):
        tag = candidate.strip()
        if tag == "*" or tag.removeprefix("W/") == wanted:
            return True
    return False


class ConditionalGetMiddleware:
    """Weak ETags and ``304 Not Modified`` for JSON ``GET`` responses (see the module docstring).

    Responses that say ``no-store`` are left alone, and so are those that already carry an ``ETag``
    (the version tags used with ``If-Match``), except that they are marked ``private, no-store``.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] != "GET":
            await self.app(scope, receive, send)
            return
        if_none_match = Headers(scope=scope).get("if-none-match")
        start: Message | None = None
        chunks: list[bytes] = []
        size = 0
        passthrough = False

        async def send_wrapper(message: Message) -> None:
            nonlocal start, size, passthrough
            if passthrough:
                await send(message)
                return
            if message["type"] == "http.response.start":
                headers = Headers(raw=message["headers"])
                if (
                    message["status"] != 200
                    or not headers.get("content-type", "").startswith("application/json")
                    or "etag" in headers
                    or "no-store" in headers.get("cache-control", "")
                ):
                    if (
                        message["status"] == 200
                        and "etag" in headers
                        and "cache-control" not in headers
                    ):
                        MutableHeaders(scope=message)["Cache-Control"] = (
                            VERSION_TAGGED_CACHE_CONTROL
                        )
                    passthrough = True
                    await send(message)
                    return
                start = message
                return
            if message["type"] != "http.response.body" or start is None:
                await send(message)
                return
            chunks.append(message.get("body", b""))
            size += len(chunks[-1])
            if size > _MAX_BODY:
                passthrough = True
                await send(start)
                await send(
                    {
                        "type": "http.response.body",
                        "body": b"".join(chunks),
                        "more_body": message.get("more_body", False),
                    }
                )
                return
            if message.get("more_body", False):
                return
            body = b"".join(chunks)
            etag = body_etag(body)
            if if_none_match is not None and _matches(if_none_match, etag):
                not_modified = MutableHeaders(
                    raw=[
                        (name, value)
                        for name, value in start["headers"]
                        if name.decode("latin-1").lower() not in _DROPPED_ON_304
                    ]
                )
                not_modified["ETag"] = etag
                await send({**start, "status": 304, "headers": not_modified.raw})
                await send({"type": "http.response.body", "body": b""})
                return
            headers = MutableHeaders(scope=start)
            headers["ETag"] = etag
            await send(start)
            await send({"type": "http.response.body", "body": body})

        await self.app(scope, receive, send_wrapper)
