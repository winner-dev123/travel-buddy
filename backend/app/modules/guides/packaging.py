"""Build offline packages (BL-4.08; OFF-001).

``python -m app.modules.guides.packaging --destination portugal/lisbon [--locale en ...]`` packages
the destination's published guides, one ``guide`` package per locale (default: every locale with
guides), and its published audio tours with their narration, one ``audio_tour`` package per locale
(default: every locale with tours), into private object storage. Unchanged content keeps its
published version; changed content becomes the next version. Needs S3-compatible storage
(``MEDIA_STORAGE=s3``): the development store lives in the API process memory.

``--map`` also builds the destination's offline map region (ADR-0041) from the newest Protomaps
daily build (``PROTOMAPS_BUILD_URL``), over the destination's boundary or ``--bbox
west,south,east,north`` (countries and regions need one), up to ``--max-zoom``
(``MAP_PACK_MAX_ZOOM``, 15). ``--map-only`` builds just that.
"""

from __future__ import annotations

import argparse
import asyncio
import uuid

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.db import Database
from app.core.time import SystemClock
from app.modules.destinations.service import id_for_path
from app.modules.guides import map_regions
from app.modules.guides.models import AudioTour, DestinationGuide
from app.modules.guides.packages import (
    build_guide_package,
    build_map_region_package,
    build_tour_package,
)
from app.modules.guides.pmtiles import BBox
from app.modules.media.service import MediaSettings, ObjectStorage


def parse_bbox(value: str) -> BBox:
    """``west,south,east,north`` in degrees."""
    try:
        west, south, east, north = (float(part) for part in value.split(","))
        return BBox(west, south, east, north)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"--bbox: {exc}") from exc


async def _run(
    path: str,
    locales: list[str],
    *,
    content: bool = True,
    map_region: bool = False,
    bbox: BBox | None = None,
    max_zoom: int | None = None,
) -> list[str]:
    import app.models_registry  # noqa: F401 - operator tool: every table for the foreign keys
    from app.main import build_media_storage

    settings = get_settings()
    media = MediaSettings()
    if media.resolved_storage != "s3":
        raise SystemExit("offline packages need MEDIA_STORAGE=s3 (shared object storage)")
    database = Database.from_settings(settings, pool_size=1, max_overflow=0)
    clock = SystemClock()
    built: list[str] = []
    try:
        async with httpx.AsyncClient(follow_redirects=False) as http_client:
            storage = build_media_storage(media, http_client, clock)
            assert storage is not None
            async with database.sessionmaker() as session, session.begin():
                destination_id = await id_for_path(session, path)
                if destination_id is None:
                    raise SystemExit(f"unknown destination {path!r}")
                for kind, model, build in (
                    ("guide", DestinationGuide, build_guide_package),
                    ("audio_tour", AudioTour, build_tour_package),
                ):
                    if not content:
                        break
                    wanted = locales or sorted(
                        set(
                            await session.scalars(
                                select(model.locale).where(
                                    model.destination_id == destination_id,
                                    model.status == "published",
                                )
                            )
                        )
                    )
                    for locale in wanted:
                        package = await build(
                            session,
                            storage,
                            destination_id=destination_id,
                            locale=locale,
                            now=clock.now(),
                        )
                        if package is not None:
                            built.append(
                                f"{kind} {locale}: v{package.version} ({package.total_bytes} bytes)"
                            )
                if map_region:
                    built.append(
                        await _map_region(
                            session, storage, destination_id, clock, bbox=bbox, max_zoom=max_zoom
                        )
                    )
    finally:
        await database.dispose()
    return built


async def _map_region(
    session: AsyncSession,
    storage: ObjectStorage,
    destination_id: uuid.UUID,
    clock: SystemClock,
    *,
    bbox: BBox | None,
    max_zoom: int | None,
) -> str:
    settings = get_settings()
    # Public files on CDNs that redirect: a separate client that follows redirects.
    async with httpx.AsyncClient(
        follow_redirects=True, timeout=httpx.Timeout(120.0, connect=15.0)
    ) as client:
        try:
            reader, build_name = await map_regions.open_build(
                client, settings.protomaps_build_url, clock.now().date()
            )
            package = await build_map_region_package(
                session,
                storage,
                destination_id=destination_id,
                now=clock.now(),
                read_build=reader,
                build_name=build_name,
                fetch=map_regions.http_fetch(client),
                glyphs_url=settings.map_glyphs_url,
                max_zoom=max_zoom or settings.map_pack_max_zoom,
                max_tiles=settings.map_pack_max_tiles,
                bbox=bbox,
            )
        except map_regions.MapRegionError as exc:
            raise SystemExit(f"map_region: {exc}") from exc
    if package is None:
        return "map_region: skipped (no area of its own: pass --bbox west,south,east,north)"
    return (
        f"map_region {package.locale}: v{package.version} ({package.total_bytes} bytes, "
        f"from {build_name})"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--destination", required=True)
    parser.add_argument("--locale", action="append", default=[])
    parser.add_argument("--map", action="store_true", help="also build the offline map region")
    parser.add_argument("--map-only", action="store_true", help="build only the map region")
    parser.add_argument("--bbox", type=parse_bbox, default=None, help="west,south,east,north")
    parser.add_argument("--max-zoom", type=int, choices=range(10, 16), default=None)
    args = parser.parse_args()
    for line in asyncio.run(
        _run(
            args.destination,
            args.locale,
            content=not args.map_only,
            map_region=args.map or args.map_only,
            bbox=args.bbox,
            max_zoom=args.max_zoom,
        )
    ):
        print(line)  # noqa: T201 - CLI output


if __name__ == "__main__":
    main()
