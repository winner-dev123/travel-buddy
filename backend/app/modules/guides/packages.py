"""Offline packages (BL-4.08; OFF-001, OFF-004, OFF-005).

* **Build** (operator command or job): a ``guide`` package holds the destination's published guides
  in one locale as JSON files plus the catalog places they mention. An ``audio_tour`` package holds
  its published audio tours (GUIDE-005): each tour's document and every stop's narration file, so
  a downloaded pack plays without a connection. Audio is large, so tours are a package of their own
  rather than part of the guide pack. Files go to private storage under ``offline/<package id>/``;
  the manifest lists every file (narration included) with its size and SHA-256. An unchanged build
  is not republished; a changed one becomes the next version and retires the previous one.
  A ``map_region`` package (ADR-0041) holds the destination's area cut out of a Protomaps build
  (OpenStreetMap data), in parts, with its styles, glyphs and renderer (``map_regions``); its
  locale is ``mul``, since labels follow the reader's language.
* **License**: per user, package and device. Re-licensing is idempotent and free; a new version
  of a package the device already holds replaces the old license without using quota; otherwise
  active licenses count against ``offline.packages`` (free 1, premium 15), map packs included.
  Premium packages also need the content entitlement.
* **Manifest**: signed when issued (Ed25519). Packages past ``license_expires_at`` are no longer
  licensed, listed, described or downloadable (OFF-005).
* **Download**: ``base_url`` carries an HMAC token for one license; each file request re-checks the
  license and redirects to a short-lived storage URL.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from http import HTTPStatus
from typing import Any

from sqlalchemy import exists, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import aliased

from app.core.errors import AppError, ErrorCode
from app.core.time import Clock
from app.modules.billing import service as billing
from app.modules.billing.schemas import QuotaStatusOut
from app.modules.destinations import service as destinations
from app.modules.guides import map_regions
from app.modules.guides.map_regions import AssetFetch, RangeReader
from app.modules.guides.models import (
    AudioTour,
    DestinationGuide,
    OfflinePackage,
    OfflinePackageLicense,
)
from app.modules.guides.offline import FILE_NAME, DownloadTokens, ManifestSigner, files_hash
from app.modules.guides.pmtiles import BBox
from app.modules.guides.schemas import (
    DownloadInfo,
    OfflineLicenseList,
    OfflinePackageLicenseOut,
    OfflinePackageLicenseSummary,
    OfflinePackageList,
    OfflinePackageSummary,
)
from app.modules.guides.service import entitled, guide_document, live, tour_document
from app.modules.media import service as media
from app.modules.media.service import ObjectStorage
from app.modules.platform import service as platform

DOWNLOAD_TTL = timedelta(hours=6)
RETIRED_FILES_JOB = "offline.retired_files_cleanup"
# Far longer than DOWNLOAD_TTL: a download of the old version started before the new one was
# published always finishes. Phones keep their own copy; only the stored files go.
RETIRED_FILES_GRACE = timedelta(days=7)
_KIND_CONTENT = {
    "guide": "guide",
    "audio_tour": "audio_tour",
    "map_region": "guide",
    "bundle": "guide",
}


def _not_found() -> AppError:
    return AppError(ErrorCode.NOT_FOUND, "Package not found.")


def _unavailable() -> AppError:
    return AppError(ErrorCode.SERVICE_UNAVAILABLE, "Offline downloads aren't available yet.")


def _usable(now: datetime) -> list[Any]:
    return [
        OfflinePackage.status == "published",
        or_(OfflinePackage.license_expires_at.is_(None), OfflinePackage.license_expires_at > now),
    ]


def _active_license(now: datetime) -> list[Any]:
    return [
        OfflinePackageLicense.revoked_at.is_(None),
        or_(OfflinePackageLicense.expires_at.is_(None), OfflinePackageLicense.expires_at > now),
    ]


def _summary(row: OfflinePackage, is_entitled: bool) -> OfflinePackageSummary:
    return OfflinePackageSummary(
        id=row.id,
        destination_id=row.destination_id,
        locale=row.locale,
        kind=row.kind,  # type: ignore[arg-type]
        version=row.version,
        total_bytes=row.total_bytes,
        tier=row.tier,  # type: ignore[arg-type]
        entitled=is_entitled,
        min_app_version=row.min_app_version,
        license_expires_at=row.license_expires_at,
        published_at=row.published_at,  # type: ignore[arg-type]
    )


async def _entitled(
    session: AsyncSession, user_id: uuid.UUID, row: OfflinePackage, now: datetime
) -> bool:
    return await entitled(
        session,
        user_id,
        kind=_KIND_CONTENT[row.kind],  # type: ignore[arg-type]
        content_id=row.id,
        tier=row.tier,
        at=now,
    )


async def offline_usage(session: AsyncSession, user_id: uuid.UUID, at: datetime) -> int:
    count = await session.scalar(
        select(func.count())
        .select_from(OfflinePackageLicense)
        .where(OfflinePackageLicense.user_id == user_id, *_active_license(at))
    )
    return int(count or 0)


async def quota_usage(
    session: AsyncSession, user_id: uuid.UUID, at: datetime
) -> dict[billing.Quota, int]:
    return {billing.Quota.OFFLINE_PACKAGES: await offline_usage(session, user_id, at)}


# ─────────────────────────────── build ───────────────────────────────


def _file(name: str, payload: Any) -> tuple[dict[str, Any], bytes]:
    data = json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2).encode("utf-8")
    return _binary(name, data, "application/json")


def _binary(name: str, data: bytes, content_type: str) -> tuple[dict[str, Any], bytes]:
    entry = {
        "path": name,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "content_type": content_type,
    }
    return entry, data


_AUDIO_EXTENSIONS = {"audio/mpeg": "mp3", "audio/mp4": "m4a"}


async def build_guide_package(
    session: AsyncSession,
    storage: ObjectStorage,
    *,
    destination_id: uuid.UUID,
    locale: str,
    now: datetime,
    min_app_version: str = "1.0.0",
) -> OfflinePackage | None:
    """Package the destination's published guides in ``locale`` (``None`` when there are none)."""
    rows = list(
        await session.scalars(
            select(DestinationGuide)
            .where(
                DestinationGuide.destination_id == destination_id,
                DestinationGuide.locale == locale,
                *live(DestinationGuide, now),
            )
            .order_by(DestinationGuide.slug)
        )
    )
    summaries = await destinations.summaries_by_id(session, [destination_id], [locale])
    if not rows or destination_id not in summaries:
        return None
    destination = summaries[destination_id]
    documents = [guide_document(row, destination) for row in rows]
    place_ids = sorted({p for doc in documents for s in doc.sections for p in s.place_ids}, key=str)
    places = await destinations.place_summaries(session, place_ids, [locale])
    built = [
        _file(
            "index.json",
            {
                "destination": destination.model_dump(mode="json"),
                "locale": locale,
                "guides": [
                    {"id": str(doc.id), "title": doc.title, "file": f"guide-{row.slug}.json"}
                    for doc, row in zip(documents, rows, strict=True)
                ],
            },
        ),
        *(
            _file(f"guide-{row.slug}.json", doc.model_dump(mode="json"))
            for doc, row in zip(documents, rows, strict=True)
        ),
        _file("places.json", [p.model_dump(mode="json") for p in places.values()]),
    ]
    return await _publish(
        session,
        storage,
        built,
        destination_id=destination_id,
        locale=locale,
        kind="guide",
        terms=_terms(rows),
        now=now,
        min_app_version=min_app_version,
    )


async def build_tour_package(
    session: AsyncSession,
    storage: ObjectStorage,
    *,
    destination_id: uuid.UUID,
    locale: str,
    now: datetime,
    min_app_version: str = "1.0.0",
) -> OfflinePackage | None:
    """Package the destination's published audio tours in ``locale`` with their narration files
    (``None`` when there are none, or none has a playable stop). In each tour document a stop's
    ``audio.url`` is empty and ``audio_file`` names its file in the package."""
    rows = list(
        await session.scalars(
            select(AudioTour)
            .where(
                AudioTour.destination_id == destination_id,
                AudioTour.locale == locale,
                *live(AudioTour, now),
            )
            .order_by(AudioTour.slug)
        )
    )
    summaries = await destinations.summaries_by_id(session, [destination_id], [locale])
    if not rows or destination_id not in summaries:
        return None
    destination = summaries[destination_id]
    built: list[tuple[dict[str, Any], bytes]] = []
    tours: list[dict[str, str]] = []
    packaged: list[AudioTour] = []
    for row in rows:
        document, narration = await tour_document(session, row, destination, [locale], sign=None)
        payload = document.model_dump(mode="json")
        stops = []
        for stop in payload["stops"]:
            found = await media.read_narration(session, storage, narration[uuid.UUID(stop["id"])])
            if found is None:
                continue  # its file is gone: the stop is left out, like a revoked one
            data, content_type = found
            name = f"audio-{stop['id']}.{_AUDIO_EXTENSIONS.get(content_type, 'bin')}"
            built.append(_binary(name, data, content_type))
            stop["audio"] = {**stop["audio"], "url": None, "url_expires_at": None}
            stops.append({**stop, "audio_file": name})
        if not stops:
            continue
        payload["stops"] = stops
        payload["total_duration_s"] = sum(int(stop["duration_s"]) for stop in stops)
        built.append(_file(f"tour-{row.slug}.json", payload))
        tours.append({"id": str(row.id), "title": row.title, "file": f"tour-{row.slug}.json"})
        packaged.append(row)
    if not packaged:
        return None
    built.insert(
        0,
        _file(
            "index.json",
            {"destination": destination.model_dump(mode="json"), "locale": locale, "tours": tours},
        ),
    )
    return await _publish(
        session,
        storage,
        built,
        destination_id=destination_id,
        locale=locale,
        kind="audio_tour",
        terms=_terms(packaged),
        now=now,
        min_app_version=min_app_version,
    )


@dataclass(frozen=True, slots=True)
class _Terms:
    tier: str
    content_license: str
    license_expires_at: datetime | None


def _terms(rows: Sequence[DestinationGuide] | Sequence[AudioTour]) -> _Terms:
    """A pack of editorial content is premium if any item is, and expires with the first."""
    expiries = [row.rights_expire_at for row in rows if row.rights_expire_at is not None]
    return _Terms(
        tier="free" if all(row.tier == "free" for row in rows) else "premium",
        content_license=" + ".join(sorted({row.content_license for row in rows})),
        license_expires_at=min(expiries) if expiries else None,
    )


MAP_LOCALE = "mul"  # a map pack serves every language: labels follow the reader's (ADR-0041)


async def build_map_region_package(
    session: AsyncSession,
    storage: ObjectStorage,
    *,
    destination_id: uuid.UUID,
    now: datetime,
    read_build: RangeReader,
    build_name: str,
    fetch: AssetFetch,
    glyphs_url: str,
    max_zoom: int,
    max_tiles: int = map_regions.DEFAULT_MAX_TILES,
    bbox: BBox | None = None,
    min_app_version: str = "1.0.0",
) -> OfflinePackage | None:
    """Package the destination's map region (ADR-0041): the area's tiles cut out of a Protomaps
    build, styles, glyphs and the renderer, so the app draws the map with no connection. Free,
    licensed and counted like the guide pack. ``None`` when the destination is unknown or has no
    area of its own (countries and regions are too large for one pack: pass ``bbox``)."""
    summaries = await destinations.summaries_by_id(session, [destination_id], ["en"])
    if destination_id not in summaries:
        return None
    if bbox is None:
        box = await destinations.bounding_box(session, destination_id)
        if box is None:
            return None
        bbox = BBox(*box)
    region = await map_regions.extract_region(read_build, bbox, max_zoom, max_tiles=max_tiles)
    parts = map_regions.split_parts(region.data)
    renderer = await map_regions.renderer_files(fetch)
    glyphs = await map_regions.glyph_files(fetch, glyphs_url)
    style_files = {scheme: f"style-{scheme}.json" for scheme in ("dark", "light")}
    built = [
        _file(
            "index.json",
            {
                "destination": summaries[destination_id].model_dump(mode="json"),
                "bbox": bbox.as_list(),
                "min_zoom": 0,
                "max_zoom": region.max_zoom,
                "tiles": region.tiles,
                "archive": {
                    "parts": [name for name, _ in parts],
                    "part_bytes": map_regions.PART_BYTES,
                    "bytes": len(region.data),
                },
                "styles": style_files,
                "glyphs": [name for name, _ in glyphs],
                "renderer": {
                    "version": map_regions.MAPLIBRE_VERSION,
                    "script": "maplibre-gl.js",
                    "stylesheet": "maplibre-gl.css",
                },
                "attribution": map_regions.ATTRIBUTION_TEXT,
                "licenses": list(map_regions.LICENSES),
                "source": {
                    "name": "Protomaps basemap",
                    "build": build_name,
                    "version": region.source_version,
                },
            },
        ),
        *(_file(style_files[s], style) for s, style in map_regions.styles().items()),
        *(_binary(name, data, content_type) for name, data, content_type in renderer),
        *(_binary(name, data, "application/x-protobuf") for name, data in glyphs),
        *(_binary(name, data, "application/vnd.pmtiles") for name, data in parts),
    ]
    return await _publish(
        session,
        storage,
        built,
        destination_id=destination_id,
        locale=MAP_LOCALE,
        kind="map_region",
        terms=_Terms(
            tier="free",
            content_license=map_regions.CONTENT_LICENSE,
            license_expires_at=None,
        ),
        now=now,
        min_app_version=min_app_version,
    )


async def _publish(
    session: AsyncSession,
    storage: ObjectStorage,
    built: list[tuple[dict[str, Any], bytes]],
    *,
    destination_id: uuid.UUID,
    locale: str,
    kind: str,
    terms: _Terms,
    now: datetime,
    min_app_version: str,
) -> OfflinePackage:
    """Store a built package as the next version of its family, unless nothing changed."""
    files = [entry for entry, _ in built]
    digest = files_hash(files)
    family = (
        OfflinePackage.destination_id == destination_id,
        OfflinePackage.locale == locale,
        OfflinePackage.kind == kind,
    )
    current = await session.scalar(
        select(OfflinePackage)
        .where(*family, OfflinePackage.status == "published")
        .order_by(OfflinePackage.version.desc())
        .limit(1)
    )
    if current is not None and current.sha256 == digest:
        return current  # unchanged: keep the published version
    latest = await session.scalar(select(func.max(OfflinePackage.version)).where(*family))
    package = OfflinePackage(
        destination_id=destination_id,
        locale=locale,
        kind=kind,
        version=(latest or 0) + 1,
        files=files,
        total_bytes=sum(entry["bytes"] for entry in files),
        sha256=digest,
        tier=terms.tier,
        min_app_version=min_app_version,
        content_license=terms.content_license,
        license_expires_at=terms.license_expires_at,
        status="building",
        created_at=now,
    )
    session.add(package)
    await session.flush()
    for entry, data in built:
        await storage.write_private(
            f"offline/{package.id}/{entry['path']}", data, entry["content_type"]
        )
    await session.execute(
        update(OfflinePackage)
        .where(*family, OfflinePackage.status == "published")
        .values(status="retired")
    )
    package.status = "published"
    package.published_at = now
    await session.flush()
    return package


# ─────────────────────────────── service ───────────────────────────────


class OfflinePackageService:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        storage: ObjectStorage | None,
        signer: ManifestSigner | None,
        tokens: DownloadTokens,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._storage = storage
        self._signer = signer
        self._tokens = tokens

    def public_keys(self) -> list[dict[str, str]]:
        return [self._signer.public_key()] if self._signer is not None else []

    def _manifest(self, row: OfflinePackage, now: datetime) -> dict[str, Any]:
        if self._signer is None:
            raise _unavailable()
        return self._signer.sign(
            {
                "package_id": str(row.id),
                "destination_id": str(row.destination_id),
                "kind": row.kind,
                "locale": row.locale,
                "version": row.version,
                "files": row.files,
                "total_bytes": row.total_bytes,
                "sha256": row.sha256,
                "min_app_version": row.min_app_version,
                "content_license": row.content_license,
                "license_expires_at": (
                    row.license_expires_at.isoformat() if row.license_expires_at else None
                ),
                "issued_at": now.isoformat(),
            }
        )

    async def list_for_destination(
        self, destination_id: uuid.UUID, user_id: uuid.UUID
    ) -> OfflinePackageList:
        now = self._clock.now()
        async with self._sessionmaker() as session:
            if not await destinations.is_active(session, destination_id):
                raise AppError(ErrorCode.NOT_FOUND, "Destination not found.")
            rows = (
                await session.scalars(
                    select(OfflinePackage)
                    .where(OfflinePackage.destination_id == destination_id, *_usable(now))
                    .order_by(OfflinePackage.kind, OfflinePackage.locale)
                )
            ).all()
            return OfflinePackageList(
                data=[_summary(row, await _entitled(session, user_id, row, now)) for row in rows]
            )

    async def _package(
        self, session: AsyncSession, package_id: uuid.UUID, now: datetime
    ) -> OfflinePackage:
        row = await session.scalar(
            select(OfflinePackage).where(OfflinePackage.id == package_id, *_usable(now))
        )
        if row is None:
            raise _not_found()
        return row

    async def license(
        self, user_id: uuid.UUID, package_id: uuid.UUID, device_id: str, *, download_base: str
    ) -> OfflinePackageLicenseOut:
        """``download_base``: the absolute URL of ``/v1/offline-downloads`` on this API."""
        if self._signer is None or self._storage is None:
            raise _unavailable()
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            row = await self._package(session, package_id, now)
            if not await _entitled(session, user_id, row, now):
                raise AppError(
                    ErrorCode.ENTITLEMENT_REQUIRED,
                    "This download is premium content.",
                    extensions={"entitlement": "guides.premium"},
                )
            await session.execute(select(func.pg_advisory_xact_lock(4203, _lock_key(user_id))))
            existing = await session.scalar(
                select(OfflinePackageLicense)
                .where(
                    OfflinePackageLicense.user_id == user_id,
                    OfflinePackageLicense.package_id == package_id,
                    OfflinePackageLicense.device_id == device_id,
                )
                .with_for_update()
            )
            active = existing is not None and existing.revoked_at is None
            if not active:
                # A newer version of a package this device holds replaces the old license.
                older = list(
                    await session.scalars(
                        select(OfflinePackageLicense)
                        .join(OfflinePackage, OfflinePackage.id == OfflinePackageLicense.package_id)
                        .where(
                            OfflinePackageLicense.user_id == user_id,
                            OfflinePackageLicense.device_id == device_id,
                            OfflinePackage.destination_id == row.destination_id,
                            OfflinePackage.locale == row.locale,
                            OfflinePackage.kind == row.kind,
                            OfflinePackage.id != row.id,
                            *_active_license(now),
                        )
                    )
                )
                for license_row in older:
                    license_row.revoked_at = now
                await session.flush()
                snapshot = await billing.snapshot(session, user_id, at=now)
                used = await offline_usage(session, user_id, now)
                status = snapshot.quota(billing.Quota.OFFLINE_PACKAGES, used=used)
                if status.used >= status.limit:
                    raise AppError(
                        ErrorCode.QUOTA_EXCEEDED,
                        "You've reached your offline download allowance. Remove a download first.",
                        status=HTTPStatus.CONFLICT,
                        extensions={"feature_key": billing.Quota.OFFLINE_PACKAGES.value},
                    )
                if existing is None:
                    existing = OfflinePackageLicense(
                        user_id=user_id, package_id=package_id, device_id=device_id
                    )
                    session.add(existing)
                existing.granted_at = now
                existing.revoked_at = None
                existing.expires_at = row.license_expires_at
                await session.flush()
            assert existing is not None
            snapshot = await billing.snapshot(session, user_id, at=now)
            quota = snapshot.quota(
                billing.Quota.OFFLINE_PACKAGES, used=await offline_usage(session, user_id, now)
            )
            expires = now + DOWNLOAD_TTL
            return OfflinePackageLicenseOut(
                id=existing.id,
                package_id=row.id,
                device_id=device_id,
                granted_at=existing.granted_at,
                expires_at=existing.expires_at,
                manifest=self._manifest(row, now),
                download=DownloadInfo(
                    base_url=(
                        f"{download_base.rstrip('/')}/"
                        f"{self._tokens.issue(existing.id, row.id, expires)}/"
                    ),
                    expires_at=expires,
                ),
                quota=QuotaStatusOut(limit=quota.limit, used=quota.used, resets_at=quota.resets_at),
            )

    async def release(
        self, user_id: uuid.UUID, package_id: uuid.UUID, license_id: uuid.UUID
    ) -> None:
        async with self._sessionmaker() as session, session.begin():
            row = await session.get(OfflinePackageLicense, license_id, with_for_update=True)
            if row is None or row.user_id != user_id or row.package_id != package_id:
                raise AppError(ErrorCode.NOT_FOUND, "License not found.")
            row.revoked_at = row.revoked_at or self._clock.now()

    async def manifest(self, user_id: uuid.UUID, package_id: uuid.UUID) -> dict[str, Any]:
        now = self._clock.now()
        async with self._sessionmaker() as session:
            row = await self._package(session, package_id, now)
            if not await _entitled(session, user_id, row, now):
                raise AppError(
                    ErrorCode.ENTITLEMENT_REQUIRED,
                    "This download is premium content.",
                    extensions={"entitlement": "guides.premium"},
                )
            return self._manifest(row, now)

    async def my_licenses(self, user_id: uuid.UUID) -> OfflineLicenseList:
        now = self._clock.now()
        async with self._sessionmaker() as session:
            rows = (
                await session.execute(
                    select(OfflinePackageLicense, OfflinePackage)
                    .join(OfflinePackage, OfflinePackage.id == OfflinePackageLicense.package_id)
                    .where(OfflinePackageLicense.user_id == user_id, *_active_license(now))
                    .order_by(OfflinePackageLicense.granted_at.desc())
                )
            ).all()
            data = []
            for license_row, package in rows:
                data.append(
                    OfflinePackageLicenseSummary(
                        id=license_row.id,
                        package=_summary(package, await _entitled(session, user_id, package, now)),
                        device_id=license_row.device_id,
                        granted_at=license_row.granted_at,
                        expires_at=license_row.expires_at,
                    )
                )
        return OfflineLicenseList(data=data)

    async def download_url(self, token: str, file: str) -> str:
        """Where to fetch one file of a licensed package (a short-lived storage URL)."""
        if self._storage is None:
            raise _unavailable()
        now = self._clock.now()
        claims = self._tokens.read(token, now=now)
        if claims is None or not FILE_NAME.fullmatch(file):
            raise _not_found()
        license_id, package_id = claims
        async with self._sessionmaker() as session:
            license_row = await session.scalar(
                select(OfflinePackageLicense).where(
                    OfflinePackageLicense.id == license_id,
                    OfflinePackageLicense.package_id == package_id,
                    *_active_license(now),
                )
            )
            package = await session.scalar(
                select(OfflinePackage).where(
                    OfflinePackage.id == package_id,
                    OfflinePackage.status.in_(("published", "retired")),
                    OfflinePackage.files_purged_at.is_(None),
                    or_(
                        OfflinePackage.license_expires_at.is_(None),
                        OfflinePackage.license_expires_at > now,
                    ),
                )
            )
        if license_row is None or package is None:
            raise _not_found()
        if file not in {entry["path"] for entry in package.files}:
            raise _not_found()
        url, _ = self._storage.presign_get(f"offline/{package_id}/{file}")
        return url


def _lock_key(user_id: uuid.UUID) -> int:
    return int.from_bytes(user_id.bytes[:4], "big", signed=True)


async def purge_expired(session: AsyncSession) -> int:
    """Released licenses are kept 30 days (support), then deleted."""
    return await platform.delete_batch(
        session,
        OfflinePackageLicense,
        OfflinePackageLicense.revoked_at < platform.ago(days=30),
    )


async def purge_retired_files(
    sessionmaker: async_sessionmaker[AsyncSession],
    storage: ObjectStorage | None,
    now: datetime,
    *,
    limit: int = 20,
) -> int:
    """Delete the stored files of retired versions whose successor has been published for
    ``RETIRED_FILES_GRACE``. Rows stay (licenses, history); ``files_purged_at`` marks them."""
    if storage is None:
        return 0
    newer = aliased(OfflinePackage)
    superseded = exists().where(
        newer.destination_id == OfflinePackage.destination_id,
        newer.locale == OfflinePackage.locale,
        newer.kind == OfflinePackage.kind,
        newer.version > OfflinePackage.version,
        newer.published_at <= now - RETIRED_FILES_GRACE,
    )
    async with sessionmaker() as session, session.begin():
        rows = list(
            await session.scalars(
                select(OfflinePackage)
                .where(
                    OfflinePackage.status == "retired",
                    OfflinePackage.files_purged_at.is_(None),
                    superseded,
                )
                .order_by(OfflinePackage.created_at)
                .with_for_update(skip_locked=True, of=OfflinePackage)
                .limit(limit)
            )
        )
        for row in rows:
            for entry in row.files:
                await storage.delete_private(f"offline/{row.id}/{entry['path']}")
            row.files_purged_at = now
        return len(rows)


def make_handlers(
    sessionmaker: async_sessionmaker[AsyncSession],
    clock: Clock,
    storage: ObjectStorage | None,
) -> dict[str, platform.JobHandler]:
    async def retired_files(job: platform.Job) -> None:
        await purge_retired_files(sessionmaker, storage, clock.now())

    return {RETIRED_FILES_JOB: retired_files}
