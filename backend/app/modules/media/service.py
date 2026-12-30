"""Media uploads (BL-1.08, POST-004, SAFE-004, docs/02 §11, docs/05 §7).

1. ``create_upload`` validates purpose, type and size, records the asset (``pending_upload``) and
   returns a 5-minute presigned PUT to the quarantine bucket.
2. ``finalize`` checks the object arrived and queues processing (``scanning``).
3. The ``media.process`` job verifies size, SHA-256 and magic bytes, runs the malware scanner,
   re-encodes to metadata-free WebP variants in the public bucket and marks the asset ``ready``,
   or ``rejected`` with a reason. Quarantine objects are deleted either way. Voice clips for
   messages (DM-017, ADR-0040) are checked structurally instead of re-encoded: sound tracks only,
   metadata blanked, their real length stored. Audio tour narration (``editorial_audio``,
   GUIDE-005) is checked the same way (MP4/M4A or MP3) and kept in private storage.

Video and HEIC are accepted by the contract but not processed yet (415 until the transcoding
service lands); rejected media never becomes reachable.
"""

from __future__ import annotations

import hashlib
import logging
import uuid
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime, timedelta
from typing import Protocol

from sqlalchemy import delete, func, literal, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError, ErrorCode, FieldError
from app.core.ids import uuid7
from app.core.security.principal import Permission, Principal
from app.modules.media.config import MediaSettings as MediaSettings  # re-export for other modules
from app.modules.media.models import MediaAsset, MediaPurpose, MediaStatus, RejectionReason
from app.modules.media.processing import (
    MAX_NARRATION_MS,
    RejectedMediaError,
    process_audio,
    process_image,
    process_mp3,
    sniff,
    verify,
)
from app.modules.media.schemas import (
    CreateMediaUploadRequest,
    EditorialMedia,
    MediaAssetOut,
    MediaAttribution,
    MediaRef,
    MediaUpload,
    NarrationAsset,
    UploadTarget,
)
from app.modules.media.storage import ObjectStorage as ObjectStorage  # re-export for other modules
from app.modules.media.storage import ObjectTooLargeError
from app.modules.platform import service as platform

logger = logging.getLogger(__name__)

PROCESS_JOB = "media.process"
DELETE_OBJECTS_JOB = "media.delete_objects"
UPLOAD_ROUTE = "POST /v1/media/uploads"
MB = 1024 * 1024
IMAGES = frozenset({"image/jpeg", "image/png", "image/webp", "image/heic"})
STILL_IMAGES = frozenset({"image/jpeg", "image/png", "image/webp"})
VIDEOS = frozenset({"video/mp4", "video/quicktime"})
# Voice messages (DM-017): AAC in an MP4/M4A container, what both phones record natively.
AUDIO = frozenset({"audio/mp4"})
# Audio tour narration (GUIDE-005): AAC in MP4/M4A, or MP3.
NARRATION = frozenset({"audio/mp4", "audio/mpeg"})
ALL_AUDIO = AUDIO | NARRATION
# Uploaded by content staff with a credit; published only once a staff member verified the rights.
EDITORIAL_PURPOSES = frozenset({MediaPurpose.EDITORIAL, MediaPurpose.EDITORIAL_AUDIO})

# docs/05 §7: purpose → (allowed types, max image bytes, max video bytes)
LIMITS: Mapping[str, tuple[frozenset[str], int, int]] = {
    MediaPurpose.POST: (IMAGES | VIDEOS, 25 * MB, 200 * MB),
    MediaPurpose.AVATAR: (IMAGES, 10 * MB, 0),
    MediaPurpose.MESSAGE: (IMAGES | AUDIO, 25 * MB, 0),
    MediaPurpose.GROUP_COVER: (STILL_IMAGES, 10 * MB, 0),
    MediaPurpose.CHALLENGE: (STILL_IMAGES, 10 * MB, 0),
    MediaPurpose.EDITORIAL: (STILL_IMAGES, 25 * MB, 0),
    MediaPurpose.EDITORIAL_AUDIO: (NARRATION, 0, 0),
    MediaPurpose.PROVIDER: (STILL_IMAGES, 10 * MB, 0),
    MediaPurpose.PROVIDER_DOCUMENT: (IMAGES, 15 * MB, 0),
    # Photos of a visit (ADR-0043): images as large as a post's; video comes at a later stage.
    MediaPurpose.ITINERARY: (IMAGES, 25 * MB, 0),
}
# Voice clips: 3 minutes of AAC is about 3 MB at 128 kbit/s (the apps record at 64 kbit/s mono).
# Narration: 30 minutes of 256 kbit/s MP3 is about 58 MB.
AUDIO_MAX_BYTES: Mapping[str, int] = {
    MediaPurpose.MESSAGE: 10 * MB,
    MediaPurpose.EDITORIAL_AUDIO: 60 * MB,
}
PROCESSABLE = STILL_IMAGES | ALL_AUDIO  # HEIC needs a decoder, video a transcoding service
# How long a listener's link to narration stays valid: a whole stop, with pauses and seeking.
NARRATION_URL_TTL = timedelta(hours=1)


class MalwareScanner(Protocol):
    async def scan(self, data: bytes) -> bool:
        """True when the content is clean."""
        ...


class NoopScanner:
    """Development stand-in. SAFE-004 requires a real scanner (and CSAM hash matching) before
    launch: tracked in the backlog."""

    async def scan(self, data: bytes) -> bool:
        return True


# Mints a short-lived URL for a private object: (url, expires_at). Supplied by the composition
# root from the storage adapter; only call it after authorizing the viewer.
Signer = Callable[[str], tuple[str, datetime]]

# Purposes whose processed variants are private and served through signed URLs (BL-3.05, DM-002).
PRIVATE_PURPOSES = frozenset(
    {
        MediaPurpose.MESSAGE,
        MediaPurpose.PROVIDER_DOCUMENT,
        MediaPurpose.EDITORIAL_AUDIO,
        MediaPurpose.ITINERARY,
    }
)


def private_signer(storage: ObjectStorage | None) -> Signer | None:
    return storage.presign_get if storage is not None else None


def narration_signer(storage: ObjectStorage | None) -> Signer | None:
    """Links to tour narration last an hour, so a stop plays (and seeks) to its end."""
    if storage is None:
        return None
    return lambda key: storage.presign_get(key, ttl=NARRATION_URL_TTL)


def _keys(assets: Sequence[MediaAsset]) -> tuple[list[str], list[str]]:
    """Stored variant keys split into (public, private)."""
    public = [str(v["key"]) for a in assets for v in (a.variants or []) if not v.get("private")]
    private = [str(v["key"]) for a in assets for v in (a.variants or []) if v.get("private")]
    return public, private


def _ref(asset: MediaAsset, sign: Signer | None = None, *, held: bool = False) -> MediaRef:
    """``held``: staff reviewing a report also see assets kept after their content was deleted
    (``withhold_assets``)."""
    variants = asset.variants or []
    shown = (MediaStatus.READY, MediaStatus.DELETED) if held else (MediaStatus.READY,)
    ready = asset.status in shown and bool(variants)
    largest = variants[0] if variants else None
    url: str | None = None
    expires_at: datetime | None = None
    if ready and largest:
        if largest.get("private"):
            if sign is not None:
                url, expires_at = sign(str(largest["key"]))
        else:
            url = str(largest["url"])
    return MediaRef(
        id=asset.id,
        kind=(
            "audio"
            if asset.mime_type.startswith("audio/")
            else "video"
            if asset.mime_type in VIDEOS
            else "image"
        ),
        status="ready"
        if ready
        else "processing"
        if asset.status in (MediaStatus.PENDING_UPLOAD, MediaStatus.SCANNING)
        else "unavailable",
        url=url,
        url_expires_at=expires_at,
        width=int(largest["width"]) if ready and largest and "width" in largest else None,
        height=int(largest["height"]) if ready and largest and "height" in largest else None,
        duration_ms=asset.duration_ms,
        alt_text=asset.alt_text,
        attribution=_attribution(asset),
    )


def _attribution(asset: MediaAsset) -> MediaAttribution | None:
    if asset.attribution_text is None or asset.attribution_license is None:
        return None
    return MediaAttribution(
        text=asset.attribution_text, license=asset.attribution_license, url=asset.attribution_url
    )


def _out(asset: MediaAsset, sign: Signer | None = None) -> MediaAssetOut:
    return MediaAssetOut.model_validate(
        {
            "id": asset.id,
            "purpose": asset.purpose,
            "status": asset.status,
            "mime_type": asset.mime_type,
            "bytes": asset.bytes,
            "width": asset.width,
            "height": asset.height,
            "duration_ms": asset.duration_ms,
            "rejection_reason": asset.rejection_reason,
            "ref": _ref(asset, sign) if asset.status != MediaStatus.DELETED else None,
            "created_at": asset.created_at,
        }
    )


class MediaService:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        storage: ObjectStorage | None,
        max_pending: int = 20,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._storage = storage
        self._max_pending = max_pending

    def _store(self) -> ObjectStorage:
        if self._storage is None:
            raise AppError(ErrorCode.SERVICE_UNAVAILABLE, "Uploads are not available yet.")
        return self._storage

    async def create_upload(
        self, principal: Principal, request: CreateMediaUploadRequest, *, idempotency_key: uuid.UUID
    ) -> tuple[MediaUpload, bool]:
        storage = self._store()
        if not principal.email_verified:
            raise AppError(ErrorCode.EMAIL_UNVERIFIED, "Verify your email to upload media.")
        allowed, image_max, video_max = LIMITS[request.purpose]
        if request.mime_type not in allowed:
            raise AppError(
                ErrorCode.UNSUPPORTED_MEDIA_TYPE,
                f"{request.mime_type} is not accepted for {request.purpose} media.",
            )
        if request.mime_type not in PROCESSABLE:
            raise AppError(
                ErrorCode.UNSUPPORTED_MEDIA_TYPE,
                "Only JPEG, PNG and WebP images and voice clips can be uploaded for now.",
            )
        if request.purpose in EDITORIAL_PURPOSES:
            # Content staff only; the credit is part of the upload (DEST-007).
            if Permission.CONTENT_DESTINATIONS_WRITE not in principal.permissions:
                raise AppError(ErrorCode.FORBIDDEN, "Editorial media is uploaded by content staff.")
            if request.attribution is None:
                raise AppError(
                    ErrorCode.VALIDATION_FAILED,
                    "Editorial media needs its credit and license.",
                    errors=[
                        FieldError(
                            field="attribution",
                            code="required",
                            message="Editorial media needs its credit and license.",
                        )
                    ],
                )
        elif request.attribution is not None:
            raise AppError(
                ErrorCode.VALIDATION_FAILED,
                "Only editorial media carries an attribution.",
                errors=[
                    FieldError(
                        field="attribution",
                        code="not_allowed",
                        message="Only editorial media carries an attribution.",
                    )
                ],
            )
        max_bytes = (
            video_max
            if request.mime_type in VIDEOS
            else AUDIO_MAX_BYTES.get(request.purpose, 0)
            if request.mime_type in ALL_AUDIO
            else image_max
        )
        if request.bytes > max_bytes:
            raise AppError(
                ErrorCode.PAYLOAD_TOO_LARGE,
                f"Files for this purpose can be up to {max_bytes} bytes.",
            )
        async with self._sessionmaker() as session, session.begin():
            replay = await platform.idempotency.claim(
                session,
                user_id=principal.user_id,
                key=idempotency_key,
                route=UPLOAD_ROUTE,
                payload=request.model_dump(mode="json"),
            )
            if replay is not None:
                return MediaUpload.model_validate(replay.body), True
            pending = await session.scalar(
                select(func.count())
                .select_from(MediaAsset)
                .where(
                    MediaAsset.owner_id == principal.user_id,
                    MediaAsset.status == MediaStatus.PENDING_UPLOAD,
                    MediaAsset.created_at > func.now() - timedelta(hours=1),
                )
            )
            if (pending or 0) >= self._max_pending:
                raise AppError(
                    ErrorCode.CONFLICT, "Too many unfinished uploads. Finish or wait for them."
                )
            media_id = uuid7()
            key = f"{principal.user_id}/{media_id}"
            credit = request.attribution
            asset = MediaAsset(
                id=media_id,
                owner_id=principal.user_id,
                purpose=request.purpose,
                status=MediaStatus.PENDING_UPLOAD,
                mime_type=request.mime_type,
                bytes=request.bytes,
                sha256=request.sha256,
                width=request.width,
                height=request.height,
                duration_ms=request.duration_ms,
                alt_text=request.alt_text,
                quarantine_key=key,
                attribution_text=credit.text if credit else None,
                attribution_license=credit.license if credit else None,
                attribution_url=credit.url if credit else None,
            )
            session.add(asset)
            target = storage.presign_put(
                key, content_type=request.mime_type, content_length=request.bytes
            )
            out = MediaUpload(
                media_id=media_id,
                upload=UploadTarget(
                    url=target.url, headers=target.headers, expires_at=target.expires_at
                ),
                max_bytes=max_bytes,
            )
            await platform.idempotency.complete(
                session,
                user_id=principal.user_id,
                key=idempotency_key,
                status=201,
                body=out.model_dump(mode="json"),
            )
        return out, False

    async def get(self, owner_id: uuid.UUID, media_id: uuid.UUID) -> MediaAssetOut:
        async with self._sessionmaker() as session:
            asset = await session.get(MediaAsset, media_id)
            if asset is None or asset.owner_id != owner_id:
                raise AppError(ErrorCode.NOT_FOUND, "Media not found.")
            return _out(asset, private_signer(self._storage))

    async def finalize(self, owner_id: uuid.UUID, media_id: uuid.UUID) -> MediaAssetOut:
        storage = self._store()
        async with self._sessionmaker() as session, session.begin():
            asset = await session.get(MediaAsset, media_id, with_for_update=True)
            if asset is None or asset.owner_id != owner_id:
                raise AppError(ErrorCode.NOT_FOUND, "Media not found.")
            if asset.status in (MediaStatus.SCANNING, MediaStatus.READY):
                return _out(asset)  # finalizing again is harmless
            if asset.status != MediaStatus.PENDING_UPLOAD:
                raise AppError(ErrorCode.CONFLICT, f"This media is {asset.status}.")
            if await storage.quarantine_size(asset.quarantine_key) is None:
                raise AppError(ErrorCode.CONFLICT, "Upload the file before finalizing it.")
            asset.status = MediaStatus.SCANNING
            asset.finalized_at = func.now()
            await platform.enqueue(
                session,
                queue="default",
                kind=PROCESS_JOB,
                payload={"media_id": str(media_id)},
                dedupe_key=f"media:{media_id}",
            )
            await session.flush()
            await session.refresh(asset)
            return _out(asset)


async def _store_image(
    storage: ObjectStorage,
    data: bytes,
    owner: uuid.UUID | None,
    media_id: uuid.UUID,
    private: bool,
    prefix: str,
    variants: list[dict[str, object]],
) -> tuple[int, int]:
    """Re-encodes to WebP variants; each written variant is recorded in ``variants`` at once, so a
    later failure can delete it. Returns the original size."""
    processed = process_image(data)
    for variant in processed.variants:
        if private:  # message attachments, itinerary photos: never in the public bucket (BL-3.05)
            private_key = f"pm/{owner}/{media_id}/{variant.width}.webp"
            await storage.write_private(private_key, variant.data, "image/webp")
            variants.append(
                {
                    "width": variant.width,
                    "height": variant.height,
                    "key": private_key,
                    "private": True,
                }
            )
            continue
        public_key = f"{prefix}/{media_id}/{variant.width}.webp"
        await storage.write_public(public_key, variant.data, "image/webp")
        variants.append(
            {
                "width": variant.width,
                "height": variant.height,
                "key": public_key,
                "url": storage.public_url(public_key),
            }
        )
    return processed.width, processed.height


async def _store_audio(
    storage: ObjectStorage,
    data: bytes,
    owner: uuid.UUID | None,
    media_id: uuid.UUID,
    purpose: str,
    declared: str,
    variants: list[dict[str, object]],
) -> int:
    """A checked voice clip (DM-017, ADR-0040) or tour narration (GUIDE-005) in private storage;
    returns its real length."""
    if purpose == MediaPurpose.EDITORIAL_AUDIO:
        # Narration outlives its uploader (the platform owns it once verified): no owner in the key.
        if declared == "audio/mpeg":
            audio = process_mp3(data)
            private_key = f"ea/{media_id}/narration.mp3"
        else:
            audio = process_audio(data, max_ms=MAX_NARRATION_MS)
            private_key = f"ea/{media_id}/narration.m4a"
        await storage.write_private(private_key, audio.data, declared)
        variants.append(
            {
                "key": private_key,
                "private": True,
                "content_type": declared,
                "bytes": len(audio.data),
            }
        )
        return audio.duration_ms
    if purpose != MediaPurpose.MESSAGE:  # voice clips are message attachments only (LIMITS)
        raise RejectedMediaError(RejectionReason.PROCESSING_FAILED)
    clip = process_audio(data)
    private_key = f"pm/{owner}/{media_id}/voice.m4a"
    await storage.write_private(private_key, clip.data, "audio/mp4")
    variants.append({"key": private_key, "private": True})
    return clip.duration_ms


async def process(
    sessionmaker: async_sessionmaker[AsyncSession],
    storage: ObjectStorage,
    scanner: MalwareScanner,
    media_id: uuid.UUID,
) -> str:
    """Verify, scan and re-encode one asset; returns its final status."""
    async with sessionmaker() as session:
        asset = await session.get(MediaAsset, media_id)
        if asset is None or asset.status != MediaStatus.SCANNING:
            return asset.status if asset else "missing"
        key, owner, declared = asset.quarantine_key, asset.owner_id, asset.mime_type
        purpose = asset.purpose
        private = purpose in PRIVATE_PURPOSES
        prefix = "e" if asset.purpose == MediaPurpose.EDITORIAL else f"m/{owner}"
        expected_bytes, expected_sha = asset.bytes, asset.sha256
    reason: str | None = None
    variants: list[dict[str, object]] = []
    width = height = duration_ms = None
    try:
        data = await storage.read_quarantine(key, max_bytes=expected_bytes)
        if data is None:
            raise RejectedMediaError(RejectionReason.PROCESSING_FAILED)
        verify(
            data,
            declared_type=declared,
            declared_bytes=expected_bytes,
            declared_sha256=expected_sha,
        )
        if not await scanner.scan(data):
            raise RejectedMediaError(RejectionReason.MALWARE)
        if declared in ALL_AUDIO:
            duration_ms = await _store_audio(
                storage, data, owner, media_id, purpose, declared, variants
            )
        else:
            width, height = await _store_image(
                storage, data, owner, media_id, private, prefix, variants
            )
    except ObjectTooLargeError:
        reason = RejectionReason.TOO_LARGE
    except RejectedMediaError as rejected:
        reason = rejected.reason
    await storage.delete_quarantine(key)
    async with sessionmaker() as session, session.begin():
        values: dict[str, object] = {"processed_at": func.now()}
        if reason is None:
            values |= {
                "status": MediaStatus.READY,
                "variants": variants,
                "width": width,
                "height": height,
                **({"duration_ms": duration_ms} if duration_ms is not None else {}),
            }
        else:
            values |= {"status": MediaStatus.REJECTED, "rejection_reason": reason}
        await session.execute(
            update(MediaAsset)
            .where(MediaAsset.id == media_id, MediaAsset.status == MediaStatus.SCANNING)
            .values(**values)
        )
        platform.record_event(
            session,
            aggregate_type="media",
            aggregate_id=media_id,
            event_type="media.ready" if reason is None else "media.rejected",
            payload={
                "media_id": str(media_id),
                "owner_id": str(owner) if owner else None,
                "reason": reason,
            },
        )
    if reason is not None:
        for written in variants:  # a rejection after partial writes leaves nothing reachable
            if written.get("private"):
                await storage.delete_private(str(written["key"]))
            else:
                await storage.delete_public(str(written["key"]))
        logger.info("media rejected", extra={"reason": reason})
    return MediaStatus.READY if reason is None else MediaStatus.REJECTED


def make_handlers(
    sessionmaker: async_sessionmaker[AsyncSession],
    storage: ObjectStorage | None,
    scanner: MalwareScanner,
) -> dict[str, platform.JobHandler]:
    async def handle(job: platform.Job) -> None:
        if storage is None:
            raise platform.PermanentJobError("media storage is not configured")
        await process(sessionmaker, storage, scanner, uuid.UUID(str(job.payload["media_id"])))

    async def delete_objects(job: platform.Job) -> None:
        if storage is None:
            raise platform.PermanentJobError("media storage is not configured")
        for key in job.payload.get("public_keys") or []:
            await storage.delete_public(str(key))
        for key in job.payload.get("private_keys") or []:
            await storage.delete_private(str(key))
        for key in job.payload.get("quarantine_keys") or []:
            await storage.delete_quarantine(str(key))

    return {PROCESS_JOB: handle, DELETE_OBJECTS_JOB: delete_objects}


async def schedule_owner_erasure(session: AsyncSession, owner_id: uuid.UUID) -> int:
    """Queue deletion of every stored object of an owner's media (account deletion saga); the
    rows themselves go with the account. Returns the number of assets."""
    assets = (
        await session.scalars(select(MediaAsset).where(MediaAsset.owner_id == owner_id))
    ).all()
    public, private = _keys(assets)
    quarantine = [a.quarantine_key for a in assets if a.status != MediaStatus.READY]
    for start in range(0, max(len(public), len(private), len(quarantine)), 200):
        await platform.enqueue(
            session,
            queue="default",
            kind=DELETE_OBJECTS_JOB,
            payload={
                "public_keys": public[start : start + 200],
                "private_keys": private[start : start + 200],
                "quarantine_keys": quarantine[start : start + 200],
            },
        )
    return len(assets)


# ─────────────────────────────── for other modules ───────────────────────────────


async def refs(
    session: AsyncSession, media_ids: Sequence[uuid.UUID], *, sign: Signer | None = None
) -> dict[uuid.UUID, MediaRef]:
    """Renderable refs. Private media get a signed URL only when ``sign`` is given: pass it only
    after authorizing the viewer for the content that references the media."""
    if not media_ids:
        return {}
    rows = await session.scalars(select(MediaAsset).where(MediaAsset.id.in_(set(media_ids))))
    return {row.id: _ref(row, sign) for row in rows}


# ─────────────────────────────── editorial media (DEST-007) ───────────────────────────────


def _editorial_out(asset: MediaAsset) -> EditorialMedia:
    credit = _attribution(asset)
    assert credit is not None  # guaranteed by ck_media_assets__editorial_attribution
    return EditorialMedia(
        id=asset.id,
        status=asset.status,  # type: ignore[arg-type]
        attribution=credit,
        rights_verified_at=asset.rights_verified_at,
        ref=_ref(asset) if asset.status != MediaStatus.DELETED else None,
        created_at=asset.created_at,
    )


async def set_editorial_rights(
    session: AsyncSession,
    media_id: uuid.UUID,
    *,
    verified: bool,
    staff_id: uuid.UUID,
    attribution: MediaAttribution | None = None,
) -> EditorialMedia:
    """Verify (or revoke) the rights of an editorial asset; only verified assets can be
    published (``editorial_refs``). Verification moves ownership to the platform, so the asset
    no longer depends on the uploader's account. The admin module audits the call."""
    asset = await session.get(MediaAsset, media_id, with_for_update=True)
    if asset is None or asset.purpose not in EDITORIAL_PURPOSES:
        raise AppError(ErrorCode.NOT_FOUND, "Editorial media not found.")
    if asset.status in (MediaStatus.REJECTED, MediaStatus.DELETED):
        raise AppError(ErrorCode.CONFLICT, f"This media is {asset.status}.")
    if verified and asset.status != MediaStatus.READY:
        # Verifying earlier would hand the asset to the platform before the uploader finalized it.
        raise AppError(
            ErrorCode.CONFLICT, "Verify the rights once the file has finished processing."
        )
    if attribution is not None:
        asset.attribution_text = attribution.text
        asset.attribution_license = attribution.license
        asset.attribution_url = attribution.url
    if verified:
        asset.rights_verified_at = func.now()
        asset.rights_verified_by = staff_id
        asset.owner_id = None
    else:
        # A takedown: the public renditions are deleted, not only unlisted, because their URLs
        # may already be cached anywhere. Cleared rights mean uploading the image again.
        public, private = _keys([asset])
        if public or private:
            await platform.enqueue(
                session,
                queue="default",
                kind=DELETE_OBJECTS_JOB,
                payload={"public_keys": public, "private_keys": private, "quarantine_keys": []},
            )
        asset.rights_verified_at = None
        asset.rights_verified_by = None
        asset.variants = []
        asset.status = MediaStatus.DELETED
    await session.flush()
    await session.refresh(asset)
    return _editorial_out(asset)


async def staff_editorial(
    session: AsyncSession,
    *,
    rights: str,
    after: tuple[datetime, uuid.UUID] | None,
    limit: int,
) -> list[EditorialMedia]:
    """Editorial media for content staff (DEST-007), newest first. ``rights``: ``pending``
    (uploaded, not yet verified), ``verified`` or ``all``; taken-down (deleted) and rejected
    assets show only under ``all``. ``after`` is the (created_at, id) of the previous page's
    last row."""
    query = select(MediaAsset).where(MediaAsset.purpose == MediaPurpose.EDITORIAL)
    if rights == "pending":
        query = query.where(
            MediaAsset.rights_verified_at.is_(None),
            MediaAsset.status.not_in([MediaStatus.REJECTED, MediaStatus.DELETED]),
        )
    elif rights == "verified":
        query = query.where(
            MediaAsset.rights_verified_at.is_not(None), MediaAsset.status == MediaStatus.READY
        )
    if after is not None:
        query = query.where(
            tuple_(MediaAsset.created_at, MediaAsset.id)
            < tuple_(literal(after[0]), literal(after[1]))
        )
    rows = await session.scalars(
        query.order_by(MediaAsset.created_at.desc(), MediaAsset.id.desc()).limit(limit)
    )
    return [_editorial_out(row) for row in rows]


async def editorial_problem(session: AsyncSession, media_id: uuid.UUID) -> str | None:
    """Why an asset cannot be published as editorial media, or None when it can."""
    asset = await session.get(MediaAsset, media_id)
    if asset is None or asset.purpose != MediaPurpose.EDITORIAL:
        return "not_editorial"
    if asset.status != MediaStatus.READY:
        return "not_ready"
    if asset.rights_verified_at is None:
        return "rights_not_verified"
    return None


async def editorial_refs(
    session: AsyncSession, media_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, MediaRef]:
    """Refs of the given assets that may be shown as editorial media right now: ready and with
    verified rights. Revoking the rights hides an asset everywhere at once."""
    wanted = {m for m in media_ids if m is not None}
    if not wanted:
        return {}
    rows = await session.scalars(
        select(MediaAsset).where(
            MediaAsset.id.in_(wanted),
            MediaAsset.purpose == MediaPurpose.EDITORIAL,
            MediaAsset.status == MediaStatus.READY,
            MediaAsset.rights_verified_at.is_not(None),
        )
    )
    return {row.id: _ref(row) for row in rows}


# ─────────────────────────────── tour narration (GUIDE-005) ───────────────────────────────


async def narration_assets(
    session: AsyncSession, media_ids: Sequence[uuid.UUID], *, sign: Signer | None
) -> dict[uuid.UUID, NarrationAsset]:
    """Staff view of narration files in any state, with a link to listen when ready. Only call
    for content staff (the admin module checks the permission)."""
    wanted = {m for m in media_ids if m is not None}
    if not wanted:
        return {}
    rows = await session.scalars(
        select(MediaAsset).where(
            MediaAsset.id.in_(wanted), MediaAsset.purpose == MediaPurpose.EDITORIAL_AUDIO
        )
    )
    return {
        row.id: NarrationAsset(
            media_id=row.id,
            status=row.status,  # type: ignore[arg-type]
            mime_type=row.mime_type,
            duration_ms=row.duration_ms,
            attribution=_attribution(row),
            rights_verified_at=row.rights_verified_at,
            ref=_ref(row, sign) if row.status != MediaStatus.DELETED else None,
        )
        for row in rows
    }


async def narration_problem(session: AsyncSession, media_id: uuid.UUID) -> str | None:
    """Why an asset cannot be published as tour narration, or None when it can."""
    asset = await session.get(MediaAsset, media_id)
    if asset is None or asset.purpose != MediaPurpose.EDITORIAL_AUDIO:
        return "not_editorial_audio"
    if asset.status != MediaStatus.READY:
        return "audio_not_ready"
    if asset.rights_verified_at is None:
        return "rights_not_verified"
    return None


async def is_narration(session: AsyncSession, media_id: uuid.UUID) -> bool:
    """Whether the asset is narration that can still be attached (uploaded and not rejected)."""
    found = await session.scalar(
        select(MediaAsset.id).where(
            MediaAsset.id == media_id,
            MediaAsset.purpose == MediaPurpose.EDITORIAL_AUDIO,
            MediaAsset.status.in_(
                [MediaStatus.PENDING_UPLOAD, MediaStatus.SCANNING, MediaStatus.READY]
            ),
        )
    )
    return found is not None


async def narration_refs(
    session: AsyncSession, media_ids: Sequence[uuid.UUID], *, sign: Signer | None
) -> dict[uuid.UUID, MediaRef]:
    """Refs of narration that may be played right now (ready, rights verified), with a signed
    link when ``sign`` is given: pass it only after authorizing the listener for the tour.
    Revoking the rights hides the audio everywhere at once."""
    wanted = {m for m in media_ids if m is not None}
    if not wanted:
        return {}
    rows = await session.scalars(
        select(MediaAsset).where(
            MediaAsset.id.in_(wanted),
            MediaAsset.purpose == MediaPurpose.EDITORIAL_AUDIO,
            MediaAsset.status == MediaStatus.READY,
            MediaAsset.rights_verified_at.is_not(None),
        )
    )
    return {row.id: _ref(row, sign) for row in rows}


async def read_narration(
    session: AsyncSession, storage: ObjectStorage, media_id: uuid.UUID
) -> tuple[bytes, str] | None:
    """The stored narration file and its type (offline package builds), when publishable."""
    asset = await session.get(MediaAsset, media_id)
    if (
        asset is None
        or asset.purpose != MediaPurpose.EDITORIAL_AUDIO
        or asset.status != MediaStatus.READY
        or asset.rights_verified_at is None
        or not asset.variants
    ):
        return None
    data = await storage.read_private(str(asset.variants[0]["key"]))
    return None if data is None else (data, asset.mime_type)


async def import_image(
    session: AsyncSession,
    storage: ObjectStorage,
    data: bytes,
    *,
    purpose: str,
    owner_id: uuid.UUID | None,
    alt_text: str | None = None,
    attribution: MediaAttribution | None = None,
) -> uuid.UUID:
    """Store an image handed over by an operator command (seed content) the way a finished upload
    ends up: recognized by its magic bytes, re-encoded to metadata-free WebP variants in the public
    bucket and ``ready`` at once. Editorial images need their credit, and the rights count as
    verified by whoever curated the seed file, so the platform owns them (``owner_id`` NULL)."""
    if purpose not in set(MediaPurpose):
        raise ValueError(f"unknown purpose {purpose!r}")
    mime = sniff(data)
    if mime not in STILL_IMAGES:
        raise ValueError(f"not a JPEG, PNG or WebP image ({mime or 'unknown type'})")
    editorial = purpose == MediaPurpose.EDITORIAL
    if editorial and attribution is None:
        raise ValueError("editorial images need an attribution")
    if not editorial and owner_id is None:
        raise ValueError(f"{purpose} images need an owner")
    try:
        processed = process_image(data)
    except RejectedMediaError as rejected:
        raise ValueError(f"the image cannot be processed ({rejected.reason})") from rejected
    media_id = uuid7()
    prefix = "e" if editorial else f"m/{owner_id}"
    variants: list[dict[str, object]] = []
    for variant in processed.variants:
        key = f"{prefix}/{media_id}/{variant.width}.webp"
        await storage.write_public(key, variant.data, "image/webp")
        variants.append(
            {
                "width": variant.width,
                "height": variant.height,
                "key": key,
                "url": storage.public_url(key),
            }
        )
    session.add(
        MediaAsset(
            id=media_id,
            owner_id=None if editorial else owner_id,
            purpose=purpose,
            status=MediaStatus.READY,
            mime_type=mime,
            bytes=len(data),
            sha256=hashlib.sha256(data).hexdigest(),
            width=processed.width,
            height=processed.height,
            alt_text=alt_text,
            quarantine_key=f"imported/{media_id}",
            variants=variants,
            finalized_at=func.now(),
            processed_at=func.now(),
            attribution_text=attribution.text if attribution else None,
            attribution_license=attribution.license if attribution else None,
            attribution_url=attribution.url if attribution else None,
            rights_verified_at=func.now() if editorial else None,
        )
    )
    await session.flush()
    return media_id


async def erase_assets(session: AsyncSession, media_ids: Sequence[uuid.UUID]) -> None:
    """Delete assets and queue deletion of their stored objects (content hard-deleted by its
    owning module)."""
    if not media_ids:
        return
    assets = (
        await session.scalars(select(MediaAsset).where(MediaAsset.id.in_(set(media_ids))))
    ).all()
    public, private = _keys(assets)
    quarantine = [a.quarantine_key for a in assets if a.status != MediaStatus.READY]
    if public or private or quarantine:
        await platform.enqueue(
            session,
            queue="default",
            kind=DELETE_OBJECTS_JOB,
            payload={
                "public_keys": public,
                "private_keys": private,
                "quarantine_keys": quarantine,
            },
        )
    await session.execute(delete(MediaAsset).where(MediaAsset.id.in_(set(media_ids))))


async def withhold_assets(session: AsyncSession, media_ids: Sequence[uuid.UUID]) -> None:
    """Legal hold: the content was deleted while under report. The assets read as ``deleted``
    to everyone (their owner included) and can't be attached again, but the stored objects stay
    for staff (``staff_refs``) until the owning module calls ``erase_assets`` once the report is
    closed."""
    if not media_ids:
        return
    await session.execute(
        update(MediaAsset)
        .where(MediaAsset.id.in_(set(media_ids)))
        .values(status=MediaStatus.DELETED)
        .execution_options(synchronize_session=False)
    )


async def staff_refs(
    session: AsyncSession,
    media_ids: Sequence[uuid.UUID],
    *,
    purposes: Sequence[str],
    sign: Signer | None,
) -> list[MediaRef]:
    """Report evidence for staff (SAFE-007), in the given order: the assets of the given
    purposes, with signed links for private ones, including assets held after their content was
    deleted. Only call after authorizing the staff member for the report; the admin module
    audits the call."""
    if not media_ids:
        return []
    rows = {
        row.id: row
        for row in await session.scalars(
            select(MediaAsset).where(
                MediaAsset.id.in_(set(media_ids)), MediaAsset.purpose.in_(list(purposes))
            )
        )
    }
    return [_ref(rows[i], sign, held=True) for i in dict.fromkeys(media_ids) if i in rows]


async def usable_ids(
    session: AsyncSession, owner_id: uuid.UUID, media_ids: Sequence[uuid.UUID], purpose: str
) -> set[uuid.UUID]:
    """The given media the owner may attach for ``purpose`` (uploaded and not rejected)."""
    if not media_ids:
        return set()
    rows = await session.scalars(
        select(MediaAsset.id).where(
            MediaAsset.id.in_(set(media_ids)),
            MediaAsset.owner_id == owner_id,
            MediaAsset.purpose == purpose,
            MediaAsset.status.in_([MediaStatus.SCANNING, MediaStatus.READY]),
        )
    )
    return set(rows)


async def content_hashes(
    session: AsyncSession, media_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, str]:
    """Each asset's SHA-256 (the same photo uploaded twice has the same one; SAFE-005)."""
    if not media_ids:
        return {}
    rows = await session.execute(
        select(MediaAsset.id, MediaAsset.sha256).where(MediaAsset.id.in_(set(media_ids)))
    )
    return dict(rows.tuples())


async def usable_types(
    session: AsyncSession, owner_id: uuid.UUID, media_ids: Sequence[uuid.UUID], purpose: str
) -> dict[uuid.UUID, str]:
    """Like ``usable_ids``, with each one's type (a message tells photos from voice clips)."""
    if not media_ids:
        return {}
    rows = await session.execute(
        select(MediaAsset.id, MediaAsset.mime_type).where(
            MediaAsset.id.in_(set(media_ids)),
            MediaAsset.owner_id == owner_id,
            MediaAsset.purpose == purpose,
            MediaAsset.status.in_([MediaStatus.SCANNING, MediaStatus.READY]),
        )
    )
    # A list, not the result itself: dict() would read the result's keys() as a mapping.
    return dict(rows.tuples().all())


async def purge_expired(session: AsyncSession) -> int:
    """Abandoned uploads after a day; rejected records after 30 days (docs/04 §14)."""
    return await platform.delete_batch(
        session,
        MediaAsset,
        (MediaAsset.status == MediaStatus.PENDING_UPLOAD)
        & (MediaAsset.created_at < platform.ago(days=1)),
    ) + await platform.delete_batch(
        session,
        MediaAsset,
        (MediaAsset.status == MediaStatus.REJECTED)
        & (MediaAsset.created_at < platform.ago(days=30)),
    )


async def export_user_data(
    session: AsyncSession, user_id: uuid.UUID
) -> dict[str, list[dict[str, object]]]:
    """Personal-data export (BL-6.03; AUTH-011): what this module holds about the user."""
    from app.modules.media.models import MediaAsset

    return {
        "media": await platform.export_rows(
            session,
            MediaAsset,
            MediaAsset.owner_id == user_id,
            exclude=("quarantine_key", "variants", "rejection_reason"),
        ),
    }
