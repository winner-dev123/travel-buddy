"""Photos for the editorial launch posts (BL-1.23, FEED-001, DEST-007).

``seed/editorial_photos.json`` names one openly licensed photo per editorial post (Wikimedia
Commons: public domain, CC0, CC BY or CC BY-SA), with its author, licence and source page, plus
the Travel Buddy Editors avatar. Two steps, so the load itself needs no network:

    python -m app.modules.social.editorial_photos fetch DIR   # download with curl (Commons
                                                               # refuses Python's HTTP clients)
    python -m app.modules.social.editorial_photos load DIR    # store and attach (idempotent)
    python -m app.modules.social.editorial_photos avatar      # replace the editors' picture
                                                               # with seed/editors_avatar.png

``load`` runs every photo through the upload pipeline (magic bytes, metadata stripped, WebP
variants) and keeps the credit on the media, so the apps show it wherever the photo appears.
Posts that already have a photo are left alone, so re-running only fills gaps.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import shutil
import subprocess
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.media import service as media
from app.modules.media.schemas import MediaAttribution
from app.modules.profiles import service as profiles
from app.modules.social.models import Post as PostRow
from app.modules.social.models import PostMedia
from app.modules.social.seeding import post_id, read_document

SEED_DIR = Path(__file__).parent / "seed"
DEFAULT_FILE = SEED_DIR / "editorial_photos.json"
EDITORS_AVATAR = SEED_DIR / "editors_avatar.png"
USER_AGENT = "TravelBuddyEditorialPhotos/1.0"
FETCH_PAUSE_SECONDS = 2.0


@dataclass(frozen=True, slots=True)
class PhotoResult:
    attached: int
    skipped: int
    missing_posts: list[str]
    avatar_set: bool


def file_name(post: str) -> str:
    """Where ``fetch`` saves the photo for ``destination#index``."""
    return post.replace("/", "_").replace("#", "_") + ".jpg"


def credit(entry: dict[str, Any]) -> MediaAttribution:
    return MediaAttribution(
        text=f"{entry['author']} / Wikimedia Commons",
        license=entry["license"],
        url=entry["page"],
    )


async def load_photos(
    session: AsyncSession,
    storage: media.ObjectStorage,
    document: dict[str, Any],
    images: Path,
    *,
    editors_account: uuid.UUID,
    avatar: bytes | None = None,
) -> PhotoResult:
    attached = skipped = 0
    missing: list[str] = []
    for entry in document["photos"]:
        destination, _, index = entry["post"].rpartition("#")
        target = post_id(destination, int(index))
        if await session.get(PostRow, target) is None:
            missing.append(entry["post"])
            continue
        if await session.scalar(select(PostMedia.media_id).where(PostMedia.post_id == target)):
            skipped += 1
            continue
        data = (images / file_name(entry["post"])).read_bytes()
        media_id = await media.import_image(
            session,
            storage,
            data,
            purpose="editorial",
            owner_id=None,
            alt_text=entry["alt"],
            attribution=credit(entry),
        )
        session.add(PostMedia(post_id=target, media_id=media_id, position=0))
        await session.flush()
        attached += 1
    avatar_set = False
    if avatar is not None and await profiles.avatar_missing(session, editors_account):
        avatar_id = await media.import_image(
            session, storage, avatar, purpose="avatar", owner_id=editors_account
        )
        avatar_set = await profiles.set_system_avatar(session, editors_account, avatar_id)
    return PhotoResult(
        attached=attached, skipped=skipped, missing_posts=missing, avatar_set=avatar_set
    )


async def replace_avatar(
    session: AsyncSession,
    storage: media.ObjectStorage,
    *,
    editors_account: uuid.UUID,
    avatar: bytes,
) -> bool:
    """Give the editors a new picture even if they have one (``load`` only fills a gap)."""
    if not await profiles.has_profile(session, editors_account):
        return False
    avatar_id = await media.import_image(
        session, storage, avatar, purpose="avatar", owner_id=editors_account
    )
    return await profiles.replace_system_avatar(session, editors_account, avatar_id)


def read_photos(path: Path = DEFAULT_FILE) -> dict[str, Any]:
    document: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return document


def fetch(document: dict[str, Any], images: Path) -> int:
    """Download the photos that are not in ``images`` yet; returns how many were fetched."""
    curl = shutil.which("curl")
    if curl is None:
        raise SystemExit("curl is needed to download from Wikimedia Commons")
    images.mkdir(parents=True, exist_ok=True)
    fetched = 0
    for entry in document["photos"]:
        target = images / file_name(entry["post"])
        if target.exists():
            continue
        subprocess.run(  # noqa: S603 - fixed argv, URLs from the reviewed seed file
            [
                curl,
                *("-sSfL", "--retry", "6", "--retry-delay", "10", "-A", USER_AGENT),
                *("-o", str(target), entry["download"]),
            ],
            check=True,
        )
        fetched += 1
        time.sleep(FETCH_PAUSE_SECONDS)  # Wikimedia rate-limits bursts (HTTP 429)
    return fetched


async def _load(images: Path | None, path: Path, *, avatar_only: bool = False) -> None:
    import httpx

    from app.core.config import get_settings
    from app.core.db import Database
    from app.core.time import SystemClock
    from app.main import build_media_storage

    settings = get_settings()
    media_settings = media.MediaSettings()
    if media_settings.resolved_storage == "local" and media_settings.media_local_dir is None:
        raise SystemExit(
            "set MEDIA_LOCAL_DIR (the API's too): in-memory storage ends with this run"
        )
    database = Database.from_settings(settings, pool_size=1, max_overflow=0)
    try:
        async with httpx.AsyncClient(timeout=60) as http:
            storage = build_media_storage(media_settings, http, SystemClock())
            if storage is None:
                raise SystemExit("media storage is disabled (MEDIA_STORAGE)")
            editors = uuid.UUID(read_document()["account"]["id"])
            async with database.sessionmaker() as session, session.begin():
                if avatar_only:
                    replaced = await replace_avatar(
                        session,
                        storage,
                        editors_account=editors,
                        avatar=EDITORS_AVATAR.read_bytes(),
                    )
                    print(  # noqa: T201 - CLI output
                        "editors avatar "
                        + ("replaced" if replaced else "unchanged: the editors aren't loaded yet")
                    )
                    return
                assert images is not None
                result = await load_photos(
                    session,
                    storage,
                    read_photos(path),
                    images,
                    editors_account=editors,
                    avatar=EDITORS_AVATAR.read_bytes(),
                )
        print(  # noqa: T201 - CLI output
            f"editorial photos: {result.attached} attached, {result.skipped} already present, "
            f"avatar {'set' if result.avatar_set else 'unchanged'}"
            + (
                f"; posts not loaded yet: {', '.join(result.missing_posts)}"
                if result.missing_posts
                else ""
            )
        )
    finally:
        await database.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description="Photos for the editorial launch posts")
    parser.add_argument("command", choices=["fetch", "load", "avatar"])
    parser.add_argument(
        "images", type=Path, nargs="?", help="directory holding the downloaded photos"
    )
    parser.add_argument("--file", type=Path, default=DEFAULT_FILE)
    args = parser.parse_args()
    if args.command == "avatar":
        asyncio.run(_load(None, args.file, avatar_only=True))
        return
    if args.images is None:
        parser.error("fetch and load need the images directory")
    if args.command == "fetch":
        count = fetch(read_photos(args.file), args.images)
        print(f"editorial photos: {count} downloaded")  # noqa: T201 - CLI output
    else:
        asyncio.run(_load(args.images, args.file))


if __name__ == "__main__":
    main()
