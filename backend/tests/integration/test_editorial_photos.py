"""Photos for the editorial launch posts (BL-1.23, FEED-001, DEST-007): stored through the upload
pipeline, credited wherever they appear, attached once, and the editors get their avatar."""

from __future__ import annotations

import asyncio
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.modules.social.editorial_photos import (
    PhotoResult,
    file_name,
    load_photos,
    replace_avatar,
)
from app.modules.social.seeding import load_editorial, read_document
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_posts import app  # noqa: F401
from tests.unit.test_media_processing import jpeg_with_gps

pytestmark = [pytest.mark.integration, pytest.mark.req("FEED-001", "DEST-007")]

EDITORS = "0193a7f0-0000-7000-8000-00000000ed17"
MANIFEST: dict[str, Any] = {
    "photos": [
        {
            "post": "portugal/lisbon#1",
            "author": "Jane Doe",
            "license": "CC BY-SA 4.0",
            "page": "https://commons.wikimedia.org/wiki/File:Pastel_de_nata.jpg",
            "download": "https://upload.wikimedia.org/example.jpg",
            "alt": "Custard tarts dusted with cinnamon",
        },
        {
            "post": "nowhere/unknown#0",
            "author": "Nobody",
            "license": "CC0",
            "page": "https://commons.wikimedia.org/wiki/File:None.jpg",
            "download": "https://upload.wikimedia.org/none.jpg",
            "alt": "Nothing",
        },
    ]
}


def _load(app: LiveApp, images: Path, avatar: bytes) -> PhotoResult:  # noqa: F811
    storage = app.client.app.state.media_storage  # type: ignore[attr-defined]

    async def run() -> PhotoResult:
        engine = create_async_engine(app.db_url)
        try:
            async with async_sessionmaker(engine)() as session, session.begin():
                await load_editorial(session, read_document())
                return await load_photos(
                    session,
                    storage,
                    MANIFEST,
                    images,
                    editors_account=uuid.UUID(EDITORS),
                    avatar=avatar,
                )
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _cleanup(app: LiveApp) -> None:  # noqa: F811
    db_scalar(
        app.db_url,
        "DELETE FROM users WHERE id = '0193a7f0-0000-7000-8000-00000000ed17' RETURNING 1",
    )
    db_scalar(
        app.db_url,
        "DELETE FROM media_assets WHERE quarantine_key LIKE 'imported/%' RETURNING 1",
    )


def test_editorial_photos_are_credited_and_attached_once(app: LiveApp, tmp_path: Path) -> None:  # noqa: F811
    _cleanup(app)
    (tmp_path / file_name("portugal/lisbon#1")).write_bytes(jpeg_with_gps(1600, 1000, 1))
    avatar = jpeg_with_gps(400, 400, 1)

    first = _load(app, tmp_path, avatar)
    assert (first.attached, first.skipped, first.avatar_set) == (1, 0, True)
    assert first.missing_posts == ["nowhere/unknown#0"]
    again = _load(app, tmp_path, avatar)
    assert (again.attached, again.skipped, again.avatar_set) == (0, 1, False)

    lisbon = app.client.get("/v1/destinations/lookup", params={"path": "portugal/lisbon"}).json()
    stories = app.client.get("/v1/public/posts", params={"destination_id": lisbon["id"]}).json()
    assert_matches_contract(stories, "PublicPostPage")
    nata = next(p for p in stories["data"] if "pastéis de nata" in p["body"])
    (photo,) = nata["media"]
    assert photo["status"] == "ready"
    assert photo["alt_text"] == "Custard tarts dusted with cinnamon"
    assert photo["attribution"] == {
        "text": "Jane Doe / Wikimedia Commons",
        "license": "CC BY-SA 4.0",
        "url": "https://commons.wikimedia.org/wiki/File:Pastel_de_nata.jpg",
    }
    served = app.client.get(urlsplit(photo["url"]).path)
    assert served.status_code == 200
    assert served.headers["content-type"] == "image/webp"
    assert b"GPS" not in served.content  # re-encoded like any upload: no metadata survives

    assert nata["author"]["avatar"]["status"] == "ready"
    assert nata["author"]["avatar"]["attribution"] is None
    _cleanup(app)


def _replace(app: LiveApp, avatar: bytes) -> bool:  # noqa: F811
    storage = app.client.app.state.media_storage  # type: ignore[attr-defined]

    async def run() -> bool:
        engine = create_async_engine(app.db_url)
        try:
            async with async_sessionmaker(engine)() as session, session.begin():
                return await replace_avatar(
                    session, storage, editors_account=uuid.UUID(EDITORS), avatar=avatar
                )
        finally:
            await engine.dispose()

    return asyncio.run(run())


def _editors_avatar(app: LiveApp) -> Any:  # noqa: F811
    return db_scalar(
        app.db_url,
        f"SELECT avatar_media_id FROM user_profiles WHERE user_id = '{EDITORS}'",  # noqa: S608
    )


def test_editors_avatar_can_be_replaced(app: LiveApp, tmp_path: Path) -> None:  # noqa: F811
    _cleanup(app)
    assert _replace(app, jpeg_with_gps(400, 400, 1)) is False  # no editors account yet
    (tmp_path / file_name("portugal/lisbon#1")).write_bytes(jpeg_with_gps(1600, 1000, 1))
    _load(app, tmp_path, jpeg_with_gps(400, 400, 1))
    old = _editors_avatar(app)
    assert old is not None

    assert _replace(app, jpeg_with_gps(512, 512, 2)) is True
    new = _editors_avatar(app)
    assert new is not None
    assert new != old
    # The replaced picture is erased like any member's old avatar.
    erased = f"SELECT count(*) FROM media_assets WHERE id = '{old}'"  # noqa: S608 - our uuid
    assert db_scalar(app.db_url, erased) == 0
    lisbon = app.client.get("/v1/destinations/lookup", params={"path": "portugal/lisbon"}).json()
    stories = app.client.get("/v1/public/posts", params={"destination_id": lisbon["id"]}).json()
    author = stories["data"][0]["author"]
    assert author["avatar"]["status"] == "ready"
    assert author["avatar"]["id"] == str(new)
    _cleanup(app)
