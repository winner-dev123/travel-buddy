"""PMTiles v3 archives: just enough of the format to cut a region out of a planet build (ADR-0041).

The specification (https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md, public domain)
is small: a 127-byte header, a root directory in the first 16 KiB, optional leaf directories, then
the tiles. Directories are varint columns (tile ids as deltas, run lengths, lengths, offsets where
0 means "right after the previous tile"), compressed with the archive's internal compression.
Tile ids count tiles along a Hilbert curve, zoom after zoom.

Pure: no I/O. ``map_regions`` reads ranges of a remote build and feeds them in here; the tests
build small archives with ``write_archive`` and read them back.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import struct
from bisect import bisect_right
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any, Final

HEADER_BYTES: Final = 127
ROOT_LIMIT: Final = 16384  # header + root directory
MAX_ZOOM: Final = 15  # Protomaps builds stop at z15; maps overzoom beyond
MERCATOR_LAT: Final = 85.0511287798

COMPRESSION_UNKNOWN, COMPRESSION_NONE, COMPRESSION_GZIP = 0, 1, 2
TILE_TYPE_MVT: Final = 1


class PMTilesError(ValueError):
    """The bytes are not a PMTiles v3 archive this reader understands."""


# ─────────────────────────────── tile ids ───────────────────────────────


def zxy_to_tileid(z: int, x: int, y: int) -> int:
    """The tile's position on the Hilbert curves of every zoom (spec: "TileID")."""
    if not 0 <= z <= 26:
        raise ValueError(f"zoom {z} out of range")
    n = 1 << z
    if not (0 <= x < n and 0 <= y < n):
        raise ValueError(f"tile {z}/{x}/{y} out of range")
    acc = ((1 << (2 * z)) - 1) // 3  # tiles of every lower zoom
    d = 0
    s = n >> 1
    while s > 0:
        rx = 1 if x & s else 0
        ry = 1 if y & s else 0
        d += s * s * ((3 * rx) ^ ry)
        if ry == 0:
            if rx == 1:
                x = n - 1 - x
                y = n - 1 - y
            x, y = y, x
        s >>= 1
    return acc + d


@dataclass(frozen=True, slots=True)
class BBox:
    """West, south, east and north edges in degrees (WGS 84)."""

    min_lng: float
    min_lat: float
    max_lng: float
    max_lat: float

    def __post_init__(self) -> None:
        if not (-180 <= self.min_lng < self.max_lng <= 180):
            raise ValueError("longitudes must be west < east within -180..180")
        if not (-90 <= self.min_lat < self.max_lat <= 90):
            raise ValueError("latitudes must be south < north within -90..90")

    @property
    def center(self) -> tuple[float, float]:
        return (self.min_lng + self.max_lng) / 2, (self.min_lat + self.max_lat) / 2

    def as_list(self) -> list[float]:
        return [
            round(self.min_lng, 6),
            round(self.min_lat, 6),
            round(self.max_lng, 6),
            round(self.max_lat, 6),
        ]


def _tile_x(lng: float, z: int) -> int:
    n = 1 << z
    return min(n - 1, max(0, math.floor((lng + 180.0) / 360.0 * n)))


def _tile_y(lat: float, z: int) -> int:
    n = 1 << z
    lat = max(-MERCATOR_LAT, min(MERCATOR_LAT, lat))
    rad = math.radians(lat)
    y = (1.0 - math.log(math.tan(rad) + 1.0 / math.cos(rad)) / math.pi) / 2.0 * n
    return min(n - 1, max(0, math.floor(y)))


def tile_range(bbox: BBox, z: int) -> tuple[int, int, int, int]:
    """``(min_x, min_y, max_x, max_y)`` of the tiles covering the box at zoom ``z``."""
    return (
        _tile_x(bbox.min_lng, z),
        _tile_y(bbox.max_lat, z),
        _tile_x(bbox.max_lng, z),
        _tile_y(bbox.min_lat, z),
    )


def tile_count(bbox: BBox, max_zoom: int, min_zoom: int = 0) -> int:
    total = 0
    for z in range(min_zoom, max_zoom + 1):
        x0, y0, x1, y1 = tile_range(bbox, z)
        total += (x1 - x0 + 1) * (y1 - y0 + 1)
    return total


def tile_ids(bbox: BBox, max_zoom: int, min_zoom: int = 0) -> list[int]:
    """Every tile id covering the box from ``min_zoom`` to ``max_zoom``, ascending."""
    ids: list[int] = []
    for z in range(min_zoom, max_zoom + 1):
        x0, y0, x1, y1 = tile_range(bbox, z)
        ids.extend(zxy_to_tileid(z, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1))
    ids.sort()
    return ids


# ─────────────────────────────── header ───────────────────────────────


@dataclass(frozen=True, slots=True)
class Header:
    root_offset: int
    root_length: int
    metadata_offset: int
    metadata_length: int
    leaf_offset: int
    leaf_length: int
    data_offset: int
    data_length: int
    addressed_tiles: int
    tile_entries: int
    tile_contents: int
    clustered: bool
    internal_compression: int
    tile_compression: int
    tile_type: int
    min_zoom: int
    max_zoom: int
    bounds: BBox
    center_zoom: int
    center: tuple[float, float]


_HEADER = struct.Struct("<7sB11QBBBBBBiiiiBii")


def _e7(value: float) -> int:
    return round(value * 10_000_000)


def serialize_header(h: Header) -> bytes:
    return _HEADER.pack(
        b"PMTiles",
        3,
        h.root_offset,
        h.root_length,
        h.metadata_offset,
        h.metadata_length,
        h.leaf_offset,
        h.leaf_length,
        h.data_offset,
        h.data_length,
        h.addressed_tiles,
        h.tile_entries,
        h.tile_contents,
        1 if h.clustered else 0,
        h.internal_compression,
        h.tile_compression,
        h.tile_type,
        h.min_zoom,
        h.max_zoom,
        _e7(h.bounds.min_lng),
        _e7(h.bounds.min_lat),
        _e7(h.bounds.max_lng),
        _e7(h.bounds.max_lat),
        h.center_zoom,
        _e7(h.center[0]),
        _e7(h.center[1]),
    )


def deserialize_header(data: bytes) -> Header:
    if len(data) < HEADER_BYTES or data[:7] != b"PMTiles":
        raise PMTilesError("not a PMTiles archive")
    if data[7] != 3:
        raise PMTilesError(f"PMTiles version {data[7]} is not supported (need 3)")
    v = _HEADER.unpack(data[:HEADER_BYTES])
    try:
        bounds = BBox(v[19] / 1e7, v[20] / 1e7, v[21] / 1e7, v[22] / 1e7)
    except ValueError:
        bounds = BBox(-180, -MERCATOR_LAT, 180, MERCATOR_LAT)
    return Header(
        root_offset=v[2],
        root_length=v[3],
        metadata_offset=v[4],
        metadata_length=v[5],
        leaf_offset=v[6],
        leaf_length=v[7],
        data_offset=v[8],
        data_length=v[9],
        addressed_tiles=v[10],
        tile_entries=v[11],
        tile_contents=v[12],
        clustered=v[13] == 1,
        internal_compression=v[14],
        tile_compression=v[15],
        tile_type=v[16],
        min_zoom=v[17],
        max_zoom=v[18],
        bounds=bounds,
        center_zoom=v[23],
        center=(v[24] / 1e7, v[25] / 1e7),
    )


# ─────────────────────────────── directories ───────────────────────────────


@dataclass(slots=True)
class Entry:
    tile_id: int
    offset: int
    length: int
    run_length: int  # 0: a leaf directory


def _write_varint(out: bytearray, value: int) -> None:
    if value < 0:
        raise ValueError("varints are unsigned")
    while value >= 0x80:
        out.append((value & 0x7F) | 0x80)
        value >>= 7
    out.append(value)


def _read_varint(data: bytes, pos: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        if pos >= len(data) or shift > 63:
            raise PMTilesError("truncated directory")
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if byte < 0x80:
            return value, pos
        shift += 7


def compress(data: bytes, compression: int) -> bytes:
    if compression == COMPRESSION_GZIP:
        return gzip.compress(data, compresslevel=9, mtime=0)
    if compression in (COMPRESSION_NONE, COMPRESSION_UNKNOWN):
        return data
    raise PMTilesError(f"compression {compression} is not supported")


def decompress(data: bytes, compression: int) -> bytes:
    if compression == COMPRESSION_GZIP:
        return gzip.decompress(data)
    if compression in (COMPRESSION_NONE, COMPRESSION_UNKNOWN):
        return data
    raise PMTilesError(f"compression {compression} is not supported")


def serialize_directory(entries: Sequence[Entry]) -> bytes:
    out = bytearray()
    _write_varint(out, len(entries))
    last = 0
    for e in entries:
        _write_varint(out, e.tile_id - last)
        last = e.tile_id
    for e in entries:
        _write_varint(out, e.run_length)
    for e in entries:
        _write_varint(out, e.length)
    for i, e in enumerate(entries):
        previous = entries[i - 1] if i else None
        if previous is not None and e.offset == previous.offset + previous.length:
            _write_varint(out, 0)
        else:
            _write_varint(out, e.offset + 1)
    return bytes(out)


def deserialize_directory(data: bytes) -> list[Entry]:
    count, pos = _read_varint(data, 0)
    entries = [Entry(0, 0, 0, 0) for _ in range(count)]
    last = 0
    for e in entries:
        delta, pos = _read_varint(data, pos)
        last += delta
        e.tile_id = last
    for e in entries:
        e.run_length, pos = _read_varint(data, pos)
    for e in entries:
        e.length, pos = _read_varint(data, pos)
    for i, e in enumerate(entries):
        value, pos = _read_varint(data, pos)
        if value == 0 and i > 0:
            e.offset = entries[i - 1].offset + entries[i - 1].length
        else:
            e.offset = value - 1
    return entries


def find_entry(entries: Sequence[Entry], tile_id: int) -> Entry | None:
    """The tile's entry, or the leaf directory that may hold it; None when absent."""
    keys = [e.tile_id for e in entries]
    i = bisect_right(keys, tile_id) - 1
    if i < 0:
        return None
    e = entries[i]
    if e.run_length == 0 or tile_id < e.tile_id + e.run_length:
        return e
    return None


# ─────────────────────────────── writing ───────────────────────────────


def _directories(
    entries: list[Entry], compression: int, leaf_size: int | None = None
) -> tuple[bytes, bytes]:
    """The compressed root directory and leaf directories (the root fits the first 16 KiB).
    ``leaf_size`` forces leaves of that many entries (tests)."""
    root = compress(serialize_directory(entries), compression)
    if leaf_size is None and len(root) <= ROOT_LIMIT - HEADER_BYTES:
        return root, b""
    leaf_size = leaf_size or 4096
    while True:
        leaves = bytearray()
        pointers: list[Entry] = []
        for start in range(0, len(entries), leaf_size):
            chunk = entries[start : start + leaf_size]
            leaf = compress(serialize_directory(chunk), compression)
            pointers.append(Entry(chunk[0].tile_id, len(leaves), len(leaf), 0))
            leaves += leaf
        root = compress(serialize_directory(pointers), compression)
        if len(root) <= ROOT_LIMIT - HEADER_BYTES:
            return root, bytes(leaves)
        leaf_size *= 2


def write_archive(
    tiles: Iterable[tuple[int, bytes]],
    *,
    tile_type: int,
    tile_compression: int,
    min_zoom: int,
    max_zoom: int,
    bounds: BBox,
    metadata: dict[str, Any],
    center_zoom: int | None = None,
    internal_compression: int = COMPRESSION_GZIP,
    leaf_size: int | None = None,
) -> bytes:
    """A clustered archive of ``tiles`` (tile id, bytes as stored), identical tiles stored once."""

    entries: list[Entry] = []
    data = bytearray()
    stored: dict[bytes, tuple[int, int]] = {}
    addressed = 0
    for tile_id, content in sorted(tiles, key=lambda item: item[0]):
        if not content:
            continue
        addressed += 1
        digest = hashlib.sha256(content).digest()
        if digest in stored:
            offset, length = stored[digest]
        else:
            offset, length = len(data), len(content)
            stored[digest] = (offset, length)
            data += content
        last = entries[-1] if entries else None
        if (
            last is not None
            and last.offset == offset
            and last.length == length
            and last.tile_id + last.run_length == tile_id
        ):
            last.run_length += 1
        else:
            entries.append(Entry(tile_id, offset, length, 1))
    if not entries:
        raise PMTilesError("an archive needs at least one tile")
    root, leaves = _directories(entries, internal_compression, leaf_size)
    meta = compress(
        json.dumps(metadata, ensure_ascii=False, sort_keys=True).encode("utf-8"),
        internal_compression,
    )
    root_offset = HEADER_BYTES
    metadata_offset = root_offset + len(root)
    leaf_offset = metadata_offset + len(meta)
    data_offset = leaf_offset + len(leaves)
    header = Header(
        root_offset=root_offset,
        root_length=len(root),
        metadata_offset=metadata_offset,
        metadata_length=len(meta),
        leaf_offset=leaf_offset,
        leaf_length=len(leaves),
        data_offset=data_offset,
        data_length=len(data),
        addressed_tiles=addressed,
        tile_entries=len(entries),
        tile_contents=len(stored),
        clustered=True,
        internal_compression=internal_compression,
        tile_compression=tile_compression,
        tile_type=tile_type,
        min_zoom=min_zoom,
        max_zoom=max_zoom,
        bounds=bounds,
        center_zoom=center_zoom if center_zoom is not None else min(max_zoom, 13),
        center=bounds.center,
    )
    return serialize_header(header) + root + meta + leaves + bytes(data)


# ─────────────────────────────── reading (whole archives, for tests and checks) ─────────────


def read_tile(archive: bytes, z: int, x: int, y: int) -> bytes | None:
    """One tile of an archive held in memory (as stored, still compressed)."""
    header = deserialize_header(archive)
    tile_id = zxy_to_tileid(z, x, y)
    directory = decompress(
        archive[header.root_offset : header.root_offset + header.root_length],
        header.internal_compression,
    )
    for _ in range(4):
        entry = find_entry(deserialize_directory(directory), tile_id)
        if entry is None:
            return None
        if entry.run_length > 0:
            start = header.data_offset + entry.offset
            return archive[start : start + entry.length]
        start = header.leaf_offset + entry.offset
        directory = decompress(archive[start : start + entry.length], header.internal_compression)
    raise PMTilesError("directories nest too deep")
