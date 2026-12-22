"""Offline map regions (ADR-0041): the PMTiles format, cutting a region out of a build, the pack's
style and assets. No network: builds are synthetic archives read through an in-memory reader."""

from __future__ import annotations

import asyncio
import base64
import gzip
import hashlib
import json
from datetime import date
from typing import Any

import httpx
import pytest

from app.modules.guides import map_regions, pmtiles
from app.modules.guides.map_regions import MapRegionError
from app.modules.guides.map_style import FONTS, GLYPHS_URL, PALETTES, basemap_style, glyph_file
from app.modules.guides.pmtiles import BBox

pytestmark = pytest.mark.req("OFF-001", "GUIDE-001")

LISBON = BBox(-9.23, 38.69, -9.09, 38.80)
WORLD = BBox(-180, -85, 180, 85)


def _tile(z: int, x: int, y: int) -> bytes:
    return gzip.compress(f"tile {z}/{x}/{y}".encode(), mtime=0)


def _build(max_zoom: int = 12, *, leaf_size: int | None = 64, sea: bytes | None = None) -> bytes:
    """A synthetic planet build: every tile up to z5, then Portugal's area up to ``max_zoom``.
    With ``sea``, some tiles share one content (deduplicated like a real build)."""
    tiles: dict[int, bytes] = {}
    for z in range(0, 6):
        for x in range(1 << z):
            for y in range(1 << z):
                tiles[pmtiles.zxy_to_tileid(z, x, y)] = sea if sea and y == 0 else _tile(z, x, y)
    portugal = BBox(-10.0, 36.8, -6.0, 42.2)
    for z in range(6, max_zoom + 1):
        x0, y0, x1, y1 = pmtiles.tile_range(portugal, z)
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                tiles[pmtiles.zxy_to_tileid(z, x, y)] = _tile(z, x, y)
    return pmtiles.write_archive(
        tiles.items(),
        tile_type=pmtiles.TILE_TYPE_MVT,
        tile_compression=pmtiles.COMPRESSION_GZIP,
        min_zoom=0,
        max_zoom=max_zoom,
        bounds=WORLD,
        metadata={"vector_layers": [{"id": "earth"}], "version": "4.15.2", "secret": "x"},
        leaf_size=leaf_size,
    )


class Reader:
    """Range reads over bytes, counted like HTTP requests."""

    def __init__(self, data: bytes) -> None:
        self.data = data
        self.calls: list[tuple[int, int]] = []

    async def __call__(self, offset: int, length: int) -> bytes:
        self.calls.append((offset, length))
        return self.data[offset : offset + length]


# ─────────────────────────────── format ───────────────────────────────


def test_tile_ids_follow_the_specification() -> None:
    # Examples from the PMTiles v3 specification.
    assert pmtiles.zxy_to_tileid(0, 0, 0) == 0
    assert [pmtiles.zxy_to_tileid(1, x, y) for x, y in ((0, 0), (0, 1), (1, 1), (1, 0))] == [
        1,
        2,
        3,
        4,
    ]
    assert pmtiles.zxy_to_tileid(2, 0, 0) == 5
    assert pmtiles.zxy_to_tileid(12, 3423, 1763) == 19078479
    with pytest.raises(ValueError, match="out of range"):
        pmtiles.zxy_to_tileid(1, 2, 0)


def test_directories_round_trip_with_contiguous_and_reused_offsets() -> None:
    entries = [
        pmtiles.Entry(5, 0, 10, 1),
        pmtiles.Entry(6, 10, 7, 3),  # right after the previous: offset written as 0
        pmtiles.Entry(300, 0, 10, 1),  # deduplicated: points back
        pmtiles.Entry(100_000, 4096, 1, 0),  # a leaf
    ]
    data = pmtiles.serialize_directory(entries)
    assert data[0] == 4  # entry count first
    assert pmtiles.deserialize_directory(data) == entries


def test_header_round_trips() -> None:
    archive = _build(6, leaf_size=None)
    header = pmtiles.deserialize_header(archive)
    assert header.max_zoom == 6
    assert header.clustered
    assert header.tile_type == pmtiles.TILE_TYPE_MVT
    assert header.root_offset == pmtiles.HEADER_BYTES
    assert pmtiles.serialize_header(header) == archive[: pmtiles.HEADER_BYTES]
    with pytest.raises(pmtiles.PMTilesError):
        pmtiles.deserialize_header(b"PMTiles\x02" + bytes(200))


def test_archives_store_identical_tiles_once_and_read_back() -> None:
    sea = gzip.compress(b"sea", mtime=0)
    archive = _build(7, sea=sea)
    header = pmtiles.deserialize_header(archive)
    assert header.leaf_length > 0  # leaves forced
    assert header.tile_contents < header.addressed_tiles
    assert pmtiles.read_tile(archive, 3, 2, 0) == sea
    assert pmtiles.read_tile(archive, 3, 5, 0) == sea
    assert pmtiles.read_tile(archive, 7, 61, 48) == _tile(7, 61, 48)  # Lisbon at z7
    assert pmtiles.read_tile(archive, 7, 0, 0) is None  # outside Portugal past z5


def test_tile_ranges_cover_the_box() -> None:
    x0, y0, x1, y1 = pmtiles.tile_range(LISBON, 15)
    assert (x0, y0, x1, y1) == (15543, 12546, 15556, 12559)
    assert (x1 - x0 + 1) * (y1 - y0 + 1) == pmtiles.tile_count(LISBON, 15, 15)
    assert pmtiles.tile_ids(LISBON, 2) == sorted(pmtiles.tile_ids(LISBON, 2))


# ─────────────────────────────── extraction ───────────────────────────────


def test_a_region_is_cut_out_with_its_tiles_only() -> None:
    build = _build(12)
    reader = Reader(build)
    region = asyncio.run(map_regions.extract_region(reader, LISBON, 15))
    header = pmtiles.deserialize_header(region.data)
    # The build stops at 12: so does the region.
    assert region.max_zoom == header.max_zoom == 12
    assert region.tiles == pmtiles.tile_count(LISBON, 12)
    assert region.source_version == "4.15.2"
    assert header.bounds.as_list() == LISBON.as_list()
    for z in (0, 5, 9, 12):
        x0, y0, x1, y1 = pmtiles.tile_range(LISBON, z)
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                assert pmtiles.read_tile(region.data, z, x, y) == _tile(z, x, y)
    # Neighbouring tiles of the build are not in the region.
    x0, y0, _, _ = pmtiles.tile_range(LISBON, 12)
    assert pmtiles.read_tile(build, 12, x0 - 1, y0) is not None
    assert pmtiles.read_tile(region.data, 12, x0 - 1, y0) is None
    # Only the build's credit-free metadata is kept, with the map's attribution.
    metadata = json.loads(
        gzip.decompress(
            region.data[header.metadata_offset : header.metadata_offset + header.metadata_length]
        )
    )
    assert metadata["vector_layers"] == [{"id": "earth"}]
    assert "OpenStreetMap" in metadata["attribution"]
    assert "secret" not in metadata
    # Nearby tiles are read together: far fewer requests than tiles.
    assert len(reader.calls) < region.tiles


def test_large_areas_lose_zoom_levels_and_huge_ones_are_refused() -> None:
    assert map_regions.zoom_for(LISBON, 15, 6000) == 15
    assert pmtiles.tile_count(LISBON, 15) == 293  # about 12 by 12 km
    assert map_regions.zoom_for(LISBON, 15, 250) == 14
    with pytest.raises(MapRegionError, match="smaller --bbox"):
        map_regions.zoom_for(BBox(-10, 36, 3, 44), 15, 1000)


def test_a_changed_build_is_detected() -> None:
    build = _build(8)

    async def truncated(offset: int, length: int) -> bytes:
        return (
            build[offset : offset + length][: max(0, length - 1)] if offset > 0 else build[:16384]
        )

    with pytest.raises(MapRegionError, match="short read"):
        asyncio.run(map_regions.extract_region(truncated, LISBON, 8))


def test_the_archive_is_split_into_parts() -> None:
    data = bytes(range(256)) * 50
    parts = map_regions.split_parts(data, part_bytes=5000)
    assert [name for name, _ in parts] == [
        "region.pmtiles.000",
        "region.pmtiles.001",
        "region.pmtiles.002",
    ]
    assert b"".join(part for _, part in parts) == data


# ─────────────────────────────── assets ───────────────────────────────


def _sri(data: bytes) -> str:
    return "sha384-" + base64.b64encode(hashlib.sha384(data).digest()).decode()


def test_the_renderer_must_match_the_pinned_hashes(monkeypatch: pytest.MonkeyPatch) -> None:
    js, css = b"maplibre();", b".maplibregl-map{}"
    monkeypatch.setattr(
        map_regions,
        "RENDERER_FILES",
        (
            ("maplibre-gl.js", "https://cdn/m.js", _sri(js), "application/javascript"),
            ("maplibre-gl.css", "https://cdn/m.css", _sri(css), "text/css"),
        ),
    )
    served = {"https://cdn/m.js": js, "https://cdn/m.css": css}

    async def fetch(url: str) -> bytes | None:
        return served.get(url)

    files = asyncio.run(map_regions.renderer_files(fetch))
    assert [(name, data) for name, data, _ in files] == [
        ("maplibre-gl.js", js),
        ("maplibre-gl.css", css),
    ]
    served["https://cdn/m.js"] = b"tampered();"
    with pytest.raises(MapRegionError, match="pinned MapLibre"):
        asyncio.run(map_regions.renderer_files(fetch))


def test_the_pinned_renderer_is_the_one_the_app_pins() -> None:
    from pathlib import Path

    web_map = (
        Path(__file__).resolve().parents[3] / "mobile" / "src" / "features" / "map" / "webMap.ts"
    )
    if not web_map.exists():
        pytest.skip("mobile sources not checked out")
    source = web_map.read_text(encoding="utf-8")
    assert f"MAPLIBRE_VERSION = '{map_regions.MAPLIBRE_VERSION}'" in source
    for _, _, integrity, _ in map_regions.RENDERER_FILES:
        assert integrity in source


def test_glyphs_ship_for_both_fonts_and_missing_ranges_are_skipped() -> None:
    requested: list[str] = []

    async def fetch(url: str) -> bytes | None:
        requested.append(url)
        return None if url.endswith("/768-1023.pbf") else b"glyphs:" + url.encode()

    files = asyncio.run(map_regions.glyph_files(fetch, map_regions.DEFAULT_GLYPHS_URL))
    names = [name for name, _ in files]
    assert "glyphs-noto-sans-regular-0-255.pbf" in names
    assert "glyphs-noto-sans-medium-1024-1279.pbf" in names
    assert not any("768-1023" in name for name in names)
    assert len(files) == len(FONTS) * (len(map_regions.GLYPH_RANGES) - 1)
    assert requested[0] == (
        "https://protomaps.github.io/basemaps-assets/fonts/Noto Sans Regular/0-255.pbf"
    )


# ─────────────────────────────── style ───────────────────────────────


def _luminance(color: str) -> float:
    channels = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


def _contrast(a: str, b: str) -> float:
    high, low = sorted((_luminance(a), _luminance(b)), reverse=True)
    return (high + 0.05) / (low + 0.05)


@pytest.mark.parametrize("scheme", ["dark", "light"])
def test_the_style_works_offline_with_readable_labels(scheme: Any) -> None:
    style = basemap_style(scheme)
    assert "sprite" not in style  # no icons to fetch
    assert style["glyphs"] == GLYPHS_URL
    assert style["sources"]["protomaps"]["url"] == "pmtiles://region"
    assert "OpenStreetMap" in style["sources"]["protomaps"]["attribution"]
    ids = [layer["id"] for layer in style["layers"]]
    assert len(ids) == len(set(ids))
    assert ids[0] == "background"
    fonts = set()
    for layer in style["layers"]:
        assert "icon-image" not in layer.get("layout", {})
        if layer["type"] == "symbol":
            assert layer["metadata"]["tb:label"] is True
            fonts.update(layer["layout"]["text-font"])
    assert fonts <= set(FONTS)
    palette = PALETTES[scheme]
    for text in ("label", "label_minor", "road_label", "country_label"):
        assert _contrast(palette[text], palette["land"]) >= 4.5, text
    assert _contrast(palette["water_label"], palette["water"]) >= 4.5


def test_glyph_files_have_safe_names() -> None:
    assert glyph_file("Noto Sans Regular", "0-255") == "glyphs-noto-sans-regular-0-255.pbf"


# ─────────────────────────────── HTTP ───────────────────────────────


def test_the_newest_daily_build_is_found_by_range_reads() -> None:
    build = _build(6, leaf_size=None)
    seen: list[str] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        if request.url.path != "/20261220.pmtiles":
            return httpx.Response(404)
        start, end = request.headers["range"].removeprefix("bytes=").split("-")
        return httpx.Response(206, content=build[int(start) : int(end) + 1])

    async def run() -> tuple[bytes, str]:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            reader, name = await map_regions.open_build(
                client, "https://build.example/{date}.pmtiles", date(2026, 12, 22)
            )
            return await reader(0, 7), name

    magic, name = asyncio.run(run())
    assert (magic, name) == (b"PMTiles", "20261220.pmtiles")
    assert seen[:3] == ["/20261222.pmtiles", "/20261221.pmtiles", "/20261220.pmtiles"]


def test_a_server_ignoring_ranges_is_refused() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"PMTiles" + bytes(500))

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            await map_regions.open_build(
                client, "https://build.example/x.pmtiles", date(2026, 12, 22)
            )

    with pytest.raises(MapRegionError, match="answered 200"):
        asyncio.run(run())
