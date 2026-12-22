"""Offline map regions (ADR-0041; BL-4.08, OFF-001): a destination's area cut out of a Protomaps
daily build, with what the app needs to draw it without a connection.

* **Tiles.** The Protomaps basemap (OpenStreetMap data, ODbL) is published daily as one PMTiles
  archive (``https://build.protomaps.com/YYYYMMDD.pmtiles``, kept for a week). The region is
  read from it with HTTP range requests: the header and root directory, the leaf directories
  that cover the area, then the tiles, nearby ones fetched together. Zoom 0 to ``max_zoom``
  (15, the build's last level, by default; the map overzooms beyond). A larger area than
  ``max_tiles`` loses zoom levels from the top until it fits, down to 12.
* **Pack files.** The archive is split into 4 MiB parts (``region.pmtiles.000``…) so the app
  checks and stores it a part at a time; two styles (``map_style``), the glyphs of their two
  fonts (Noto Sans, SIL Open Font License) for the scripts most maps need, MapLibre GL JS
  (BSD-3-Clause, the version the app pins, checked against its Subresource Integrity hash) and
  ``index.json``, which says where everything is plus the attribution the map must show.

Network access is injected (``RangeReader``, ``AssetFetch``) so the tests run on a synthetic
archive with no connection.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Final

import httpx

from app.modules.guides import pmtiles
from app.modules.guides.map_style import ATTRIBUTION, FONTS, basemap_style, glyph_file
from app.modules.guides.pmtiles import BBox, Entry

logger = logging.getLogger(__name__)

RangeReader = Callable[[int, int], Awaitable[bytes]]
"""Reads ``length`` bytes at ``offset`` of the build archive."""
AssetFetch = Callable[[str], Awaitable[bytes | None]]
"""Downloads a whole file; None when it doesn't exist (404)."""

DEFAULT_BUILD_URL: Final = "https://build.protomaps.com/{date}.pmtiles"
DEFAULT_GLYPHS_URL: Final = (
    "https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf"
)
# Unicode blocks of 256 code points: Latin, Latin Extended, Greek, Cyrillic, Latin Extended
# Additional (Vietnamese) and punctuation. Chinese, Japanese and Korean labels are drawn with the
# phone's own fonts (MapLibre's localIdeographFontFamily); other scripts fall back to the
# reader's language when the tiles have it.
GLYPH_RANGES: Final = ("0-255", "256-511", "768-1023", "1024-1279", "7680-7935", "8192-8447")
PART_BYTES: Final = 4 * 1024 * 1024
MIN_ZOOM_FLOOR: Final = 12
DEFAULT_MAX_TILES: Final = 6000
MAX_ARCHIVE_BYTES: Final = 400 * 1024 * 1024
# Tiles closer than this in the build are fetched in one request (fewer round trips).
MERGE_GAP: Final = 256 * 1024
MAX_REQUEST: Final = 16 * 1024 * 1024
BUILD_LOOKBACK_DAYS: Final = 7

# The renderer the app pins (mobile/src/features/map/webMap.ts): same version and SRI hashes.
MAPLIBRE_VERSION: Final = "5.24.0"
_MAPLIBRE_CDN: Final = f"https://cdn.jsdelivr.net/npm/maplibre-gl@{MAPLIBRE_VERSION}/dist"
RENDERER_FILES: Final = (
    (
        "maplibre-gl.js",
        f"{_MAPLIBRE_CDN}/maplibre-gl.js",
        "sha384-5+cfbwT0iiub6VsQAdn6yz16nr6sDiQoHx6tm4O8OVYXHYOxcffFmCJBL0dgdvGp",
        "application/javascript",
    ),
    (
        "maplibre-gl.css",
        f"{_MAPLIBRE_CDN}/maplibre-gl.css",
        "sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK",
        "text/css",
    ),
)

ATTRIBUTION_TEXT: Final = "Protomaps © OpenStreetMap contributors"
LICENSES: Final = (
    {
        "part": "map data",
        "license": "ODbL-1.0",
        "credit": "© OpenStreetMap contributors",
        "url": "https://www.openstreetmap.org/copyright",
    },
    {
        "part": "basemap tiles",
        "license": "ODbL-1.0 (produced work)",
        "credit": "Protomaps",
        "url": "https://protomaps.com",
    },
    {
        "part": "fonts",
        "license": "OFL-1.1",
        "credit": "Noto Sans, Google",
        "url": "https://openfontlicense.org",
    },
    {
        "part": "renderer",
        "license": "BSD-3-Clause",
        "credit": "MapLibre GL JS",
        "url": "https://maplibre.org",
    },
)
CONTENT_LICENSE: Final = "ODbL-1.0"


class MapRegionError(Exception):
    """The region can't be built (source unreachable, area too large, file changed)."""


# ─────────────────────────────── extraction ───────────────────────────────


@dataclass(frozen=True, slots=True)
class RegionArchive:
    data: bytes
    tiles: int
    max_zoom: int
    source_version: str | None


def zoom_for(bbox: BBox, max_zoom: int, max_tiles: int) -> int:
    """The highest zoom, at most ``max_zoom``, whose tile pyramid fits ``max_tiles``."""
    zoom = min(max_zoom, pmtiles.MAX_ZOOM)
    while zoom > MIN_ZOOM_FLOOR and pmtiles.tile_count(bbox, zoom) > max_tiles:
        zoom -= 1
    if pmtiles.tile_count(bbox, zoom) > max_tiles:
        raise MapRegionError(
            f"the area needs {pmtiles.tile_count(bbox, zoom)} tiles even at zoom {zoom}; "
            "pass a smaller --bbox"
        )
    return zoom


def _merge(ranges: Sequence[tuple[int, int]]) -> list[tuple[int, int]]:
    """Unique (offset, length) ranges grouped into fewer requests: ``(start, end)`` spans."""
    spans: list[tuple[int, int]] = []
    for offset, length in sorted(set(ranges)):
        end = offset + length
        if spans and offset - spans[-1][1] <= MERGE_GAP and end - spans[-1][0] <= MAX_REQUEST:
            spans[-1] = (spans[-1][0], max(spans[-1][1], end))
        else:
            spans.append((offset, end))
    return spans


async def _read(read: RangeReader, offset: int, length: int) -> bytes:
    data = await read(offset, length)
    if len(data) != length:
        raise MapRegionError("the map build returned a short read (did it change?)")
    return data


async def extract_region(
    read: RangeReader, bbox: BBox, max_zoom: int, *, max_tiles: int = DEFAULT_MAX_TILES
) -> RegionArchive:
    """Cut the tiles covering ``bbox`` out of a PMTiles archive into a new, smaller archive."""
    first = await read(0, pmtiles.ROOT_LIMIT)
    header = pmtiles.deserialize_header(first)
    if header.root_offset + header.root_length > len(first):
        raise MapRegionError("the root directory is not in the first 16 KiB")
    zoom = zoom_for(bbox, min(max_zoom, header.max_zoom), max_tiles)
    wanted = pmtiles.tile_ids(bbox, zoom, header.min_zoom)
    root = pmtiles.deserialize_directory(
        pmtiles.decompress(
            first[header.root_offset : header.root_offset + header.root_length],
            header.internal_compression,
        )
    )
    found: dict[int, tuple[int, int]] = {}  # tile id -> (offset, length) in the build
    leaves: dict[tuple[int, int], list[Entry]] = {}
    pending: list[tuple[list[Entry], list[int]]] = [(root, wanted)]
    for _depth in range(4):
        next_round: dict[tuple[int, int], list[int]] = {}
        for directory, ids in pending:
            for tile_id in ids:
                entry = pmtiles.find_entry(directory, tile_id)
                if entry is None:
                    continue  # no data there (sea, or nothing mapped)
                if entry.run_length > 0:
                    found[tile_id] = (header.data_offset + entry.offset, entry.length)
                else:
                    key = (header.leaf_offset + entry.offset, entry.length)
                    next_round.setdefault(key, []).append(tile_id)
        if not next_round:
            break
        missing = [key for key in next_round if key not in leaves]
        for (offset, length), data in zip(
            missing,
            await asyncio.gather(*(_read(read, o, n) for o, n in missing)),
            strict=True,
        ):
            leaves[(offset, length)] = pmtiles.deserialize_directory(
                pmtiles.decompress(data, header.internal_compression)
            )
        pending = [(leaves[key], ids) for key, ids in next_round.items()]
    else:
        raise MapRegionError("the build's directories nest too deep")

    contents: dict[tuple[int, int], bytes] = {}
    total = 0
    for start, end in _merge(list(found.values())):
        block = await _read(read, start, end - start)
        for offset, length in {r for r in found.values() if start <= r[0] < end}:
            contents[(offset, length)] = block[offset - start : offset - start + length]
            total += length
            if total > MAX_ARCHIVE_BYTES:
                raise MapRegionError("the region is too large for one pack; pass a smaller --bbox")
    if not found:
        raise MapRegionError("the build has no tiles in this area")

    metadata: dict[str, Any] = {}
    if header.metadata_length:
        raw = await _read(read, header.metadata_offset, header.metadata_length)
        try:
            metadata = json.loads(pmtiles.decompress(raw, header.internal_compression))
        except (ValueError, OSError):
            metadata = {}
    version = metadata.get("version")
    archive = pmtiles.write_archive(
        ((tile_id, contents[r]) for tile_id, r in found.items()),
        tile_type=header.tile_type,
        tile_compression=header.tile_compression,
        min_zoom=header.min_zoom,
        max_zoom=zoom,
        bounds=bbox,
        metadata={
            "name": "Travel Buddy offline region",
            "attribution": ATTRIBUTION,
            "type": "baselayer",
            "vector_layers": metadata.get("vector_layers", []),
            **({"version": version} if isinstance(version, str) else {}),
        },
    )
    return RegionArchive(
        data=archive,
        tiles=len(found),
        max_zoom=zoom,
        source_version=version if isinstance(version, str) else None,
    )


def split_parts(data: bytes, part_bytes: int = PART_BYTES) -> list[tuple[str, bytes]]:
    """``region.pmtiles.000``, ``.001``…: the archive in parts the app checks one by one."""
    return [
        (f"region.pmtiles.{index:03d}", data[start : start + part_bytes])
        for index, start in enumerate(range(0, len(data), part_bytes))
    ]


# ─────────────────────────────── assets ───────────────────────────────


def _sri(data: bytes) -> str:
    return "sha384-" + base64.b64encode(hashlib.sha384(data).digest()).decode("ascii")


async def renderer_files(fetch: AssetFetch) -> list[tuple[str, bytes, str]]:
    """MapLibre GL JS and its stylesheet, byte for byte the files the app's SRI pins."""
    files = []
    for name, url, integrity, content_type in RENDERER_FILES:
        data = await fetch(url)
        if data is None or _sri(data) != integrity:
            raise MapRegionError(f"{name} doesn't match the pinned MapLibre {MAPLIBRE_VERSION}")
        files.append((name, data, content_type))
    return files


async def glyph_files(
    fetch: AssetFetch, url_template: str, ranges: Sequence[str] = GLYPH_RANGES
) -> list[tuple[str, bytes]]:
    """The glyph ranges of both fonts (a range the font server doesn't have is left out)."""
    files = []
    for font in FONTS:
        for glyph_range in ranges:
            url = url_template.replace("{fontstack}", font).replace("{range}", glyph_range)
            data = await fetch(url)
            if data:
                files.append((glyph_file(font, glyph_range), data))
    if not files:
        raise MapRegionError("no glyphs could be downloaded")
    return files


def styles() -> dict[str, dict[str, Any]]:
    return {"dark": basemap_style("dark"), "light": basemap_style("light")}


# ─────────────────────────────── HTTP ───────────────────────────────


class HttpRangeReader:
    """Range requests against one archive URL."""

    def __init__(self, client: httpx.AsyncClient, url: str) -> None:
        self._client = client
        self.url = url

    async def __call__(self, offset: int, length: int) -> bytes:
        try:
            response = await self._client.get(
                self.url, headers={"Range": f"bytes={offset}-{offset + length - 1}"}
            )
        except httpx.HTTPError as exc:
            raise MapRegionError(f"the map build can't be read: {exc}") from exc
        if response.status_code == httpx.codes.NOT_FOUND:
            raise FileNotFoundError(self.url)
        if response.status_code != httpx.codes.PARTIAL_CONTENT:
            raise MapRegionError(f"the map build answered {response.status_code} to a range read")
        return response.content


async def open_build(
    client: httpx.AsyncClient, url: str, today: date
) -> tuple[HttpRangeReader, str]:
    """The newest daily build: ``{date}`` in the URL is tried from today back a week."""
    candidates = (
        [
            url.replace("{date}", (today - timedelta(days=days)).strftime("%Y%m%d"))
            for days in range(BUILD_LOOKBACK_DAYS + 1)
        ]
        if "{date}" in url
        else [url]
    )
    for candidate in candidates:
        reader = HttpRangeReader(client, candidate)
        try:
            await reader(0, pmtiles.HEADER_BYTES)
        except FileNotFoundError:
            continue
        return reader, candidate.rsplit("/", 1)[-1]
    raise MapRegionError(f"no map build found at {url}")


def http_fetch(client: httpx.AsyncClient) -> AssetFetch:
    async def fetch(url: str) -> bytes | None:
        try:
            response = await client.get(url)
        except httpx.HTTPError as exc:
            raise MapRegionError(f"{url} can't be downloaded: {exc}") from exc
        if response.status_code == httpx.codes.NOT_FOUND:
            return None
        if response.status_code != httpx.codes.OK:
            raise MapRegionError(f"{url} answered {response.status_code}")
        return response.content

    return fetch
