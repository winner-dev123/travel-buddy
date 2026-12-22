"""Group voice rooms (ADR-0039).

Members of a travel group start rooms and join them; the API checks membership and hands out a
LiveKit join token, and LiveKit carries the audio. Who is in a room comes from LiveKit's webhooks,
checked against LiveKit itself when the room screen loads and before an "empty" room is ended, so
a lost webhook can't leave the list wrong or end a room people are talking in. A room ends when
someone allowed ends it, when LiveKit closes it, or EMPTY_GRACE after the last person left (or
after it started, if nobody came). Members who leave or are removed from the group are taken out
of its rooms. SEATS people talk at a time; everyone after them listens in a waiting queue and takes
the first seat that frees up. LiveKit enforces the seats: the API gives and takes the microphone
permission there.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Awaitable, Callable, Mapping, Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError, ErrorCode
from app.core.time import Clock
from app.modules.groups import service as groups
from app.modules.platform import service as platform
from app.modules.profiles import service as profiles
from app.modules.voice_rooms.domain import (
    EMPTY_GRACE,
    JOIN_TOKEN_TTL,
    LIST_RECHECK,
    LIVEKIT_DEPARTURE_TIMEOUT_S,
    LIVEKIT_EMPTY_TIMEOUT_S,
    MAX_LIVE_ROOMS_PER_GROUP,
    MAX_PARTICIPANTS,
    RECORD_RETENTION,
    SEATS,
    can_end,
    can_speak,
    livekit_room,
    room_id_from_livekit,
    seating,
)
from app.modules.voice_rooms.livekit import (
    LiveKitConfig,
    LiveKitError,
    LiveKitRooms,
    WebhookRejectedError,
    join_token,
    verify_webhook,
)
from app.modules.voice_rooms.models import VoiceRoom, VoiceRoomParticipant
from app.modules.voice_rooms.schemas import (
    CreateVoiceRoomRequest,
    VoiceRoomJoin,
    VoiceRoomList,
    VoiceRoomOut,
    VoiceRoomParticipantOut,
)

logger = logging.getLogger(__name__)

Publish = Callable[[Sequence[uuid.UUID], Mapping[str, Any]], Awaitable[None]]

STARTED_EVENT = "voice_room.started"
UPDATED_FRAME = "voice_room.updated"
MEMBER_GONE_EVENTS = ("group.member_left", "group.member_removed")
MEMBER_GONE_JOB = "voice_rooms.member_gone"


def _not_found() -> AppError:
    return AppError(ErrorCode.NOT_FOUND, "Voice room not found.")


def _unavailable() -> AppError:
    return AppError(ErrorCode.VOICE_UNAVAILABLE, "Voice rooms aren't available right now.")


def _ended() -> AppError:
    return AppError(ErrorCode.VOICE_ROOM_ENDED, "This voice room has ended.")


class VoiceRoomService:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        livekit: LiveKitConfig | None,
        rooms: LiveKitRooms | None,
        publish: Publish | None = None,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._livekit = livekit
        self._rooms = rooms
        self._publish = publish
        # When each live room was last checked against LiveKit for a room list (this process).
        self._list_checked: dict[uuid.UUID, datetime] = {}

    # ─────────────────────────────── reading ───────────────────────────────

    async def list_live(self, user_id: uuid.UUID, group_id: uuid.UUID) -> VoiceRoomList:
        async with self._sessionmaker() as session, session.begin():
            access = await self._access(session, group_id, user_id)
            if not access.group_active:
                return VoiceRoomList(items=[])
            ended = await self._sweep(session, group_id)
            rows = await self._live_rooms(session, group_id)
            items = await self._out(session, rows, user_id, access.role)
        changed = [room.id for room in rows if self._list_check_due(room.id)]
        changed = [room_id for room_id in changed if await self._reconcile(room_id)]
        if changed:
            # Someone shown as here had left: list the rooms as LiveKit has them.
            async with self._sessionmaker() as session, session.begin():
                rows = await self._live_rooms(session, group_id)
                items = await self._out(session, rows, user_id, access.role)
        await self._announce(group_id, [*ended, *changed])
        return VoiceRoomList(items=items)

    async def _live_rooms(self, session: AsyncSession, group_id: uuid.UUID) -> list[VoiceRoom]:
        return list(
            await session.scalars(
                select(VoiceRoom)
                .where(VoiceRoom.group_id == group_id, VoiceRoom.status == "live")
                .order_by(VoiceRoom.created_at)
            )
        )

    def _list_check_due(self, room_id: uuid.UUID) -> bool:
        """Whether a room list should check this room against LiveKit (at most every
        LIST_RECHECK per room, so busy group pages don't call LiveKit on every load)."""
        now = self._clock.now()
        last = self._list_checked.get(room_id)
        if last is not None and now - last < LIST_RECHECK:
            return False
        if len(self._list_checked) > 10_000:  # rooms end; don't keep them forever
            self._list_checked = {
                k: v for k, v in self._list_checked.items() if now - v < LIST_RECHECK
            }
        self._list_checked[room_id] = now
        return True

    async def get(self, user_id: uuid.UUID, room_id: uuid.UUID) -> VoiceRoomOut:
        async with self._sessionmaker() as session, session.begin():
            room = await self._room(session, room_id)
            access = await self._access(session, room.group_id, user_id)
            ended = await self._sweep(session, room.group_id)
            group_id, live = room.group_id, room.status == "live"
            [out] = await self._out(session, [room], user_id, access.role)
        # The room screen is where an accurate list matters: check it against LiveKit.
        if live and await self._reconcile(room_id):
            async with self._sessionmaker() as session, session.begin():
                room = await self._room(session, room_id)
                [out] = await self._out(session, [room], user_id, access.role)
            ended = [*ended, room_id]
        await self._announce(group_id, ended)
        return out

    # ─────────────────────────────── changes ───────────────────────────────

    async def create(
        self, user_id: uuid.UUID, group_id: uuid.UUID, body: CreateVoiceRoomRequest
    ) -> VoiceRoomOut:
        if self._livekit is None:
            raise _unavailable()
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            access = await self._access(session, group_id, user_id)
            if not access.group_active:
                raise AppError(ErrorCode.CONFLICT, "This group is archived.")
            if access.restricted:
                raise AppError(
                    ErrorCode.MEMBER_RESTRICTED, "You can't start a voice room in this group now."
                )
            # One writer per group at a time, so the room limit holds.
            await session.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
                {"key": f"voice_rooms:{group_id}"},
            )
            ended = await self._sweep(session, group_id)
            live = await session.scalar(
                select(func.count())
                .select_from(VoiceRoom)
                .where(VoiceRoom.group_id == group_id, VoiceRoom.status == "live")
            )
            if int(live or 0) >= MAX_LIVE_ROOMS_PER_GROUP:
                raise AppError(
                    ErrorCode.VOICE_ROOM_LIMIT,
                    f"A group can have {MAX_LIVE_ROOMS_PER_GROUP} voice rooms at a time.",
                )
            room = VoiceRoom(
                group_id=group_id,
                created_by=user_id,
                title=body.title,
                status="live",
                created_at=now,
                last_activity_at=now,
            )
            session.add(room)
            await session.flush()
            recipients = [m for m in await groups.member_ids(session, group_id) if m != user_id]
            platform.record_event(
                session,
                aggregate_type="voice_room",
                aggregate_id=room.id,
                event_type=STARTED_EVENT,
                payload={
                    "room_id": str(room.id),
                    "group_id": str(group_id),
                    "group_name": await groups.group_name(session, group_id),
                    "title": room.title,
                    "actor_id": str(user_id),
                    "recipient_ids": [str(m) for m in recipients],
                },
            )
            [out] = await self._out(session, [room], user_id, access.role)
        await self._announce(group_id, [*ended, room.id])
        return out

    async def join(self, user_id: uuid.UUID, room_id: uuid.UUID) -> VoiceRoomJoin:
        config = self._livekit
        if config is None:
            raise _unavailable()
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            room = await self._room(session, room_id, lock=True)
            access = await self._access(session, room.group_id, user_id)
            ended = await self._sweep(session, room.group_id)
            if room.status != "live" or not access.group_active:
                raise _ended()
            present = await self._present(session, [room.id])
            others = [p.user_id for p in present.get(room.id, []) if p.user_id != user_id]
            if len(others) >= MAX_PARTICIPANTS:
                raise AppError(ErrorCode.VOICE_ROOM_LIMIT, "This voice room is full.")
            # Joining counts as activity: the room doesn't end while people are connecting.
            room.last_activity_at = now
            me = (await profiles.authors(session, [user_id])).get(user_id)
            # A free seat means talking now; otherwise listen in the queue until one frees up.
            seated, _ = seating(
                others, listen_only=await self._listen_only(session, room.group_id, others)
            )
            speak = can_speak(restricted=access.restricted) and len(seated) < SEATS
            token = join_token(
                config,
                room=livekit_room(room.id),
                identity=user_id,
                name=me.display_name if me else "",
                can_speak=speak,
                now=now,
                ttl=JOIN_TOKEN_TTL,
                max_participants=MAX_PARTICIPANTS,
                empty_timeout_s=LIVEKIT_EMPTY_TIMEOUT_S,
                departure_timeout_s=LIVEKIT_DEPARTURE_TIMEOUT_S,
            )
            [out] = await self._out(session, [room], user_id, access.role)
        await self._announce(room.group_id, ended)
        return VoiceRoomJoin(
            room=out,
            server_url=config.url,
            token=token,
            can_speak=speak,
            expires_at=now + JOIN_TOKEN_TTL,
        )

    async def end(self, user_id: uuid.UUID, room_id: uuid.UUID) -> VoiceRoomOut:
        async with self._sessionmaker() as session, session.begin():
            room = await self._room(session, room_id, lock=True)
            access = await self._access(session, room.group_id, user_id)
            if not can_end(access.role, is_creator=room.created_by == user_id):
                raise AppError(ErrorCode.FORBIDDEN, "Only its host or a moderator can end it.")
            was_live = room.status == "live"
            if was_live:
                await self._close(session, room, reason="ended_by_member")
            [out] = await self._out(session, [room], user_id, access.role)
        if was_live:
            await self._delete_livekit_room(room.id)
            await self._announce(room.group_id, [room.id])
        return out

    # ─────────────────────────────── LiveKit webhooks ───────────────────────────────

    async def webhook(self, body: bytes, authorization: str | None) -> None:
        if self._livekit is None:
            raise _unavailable()
        now = self._clock.now()
        try:
            event = verify_webhook(self._livekit, body, authorization, now=now)
        except WebhookRejectedError as exc:
            logger.warning("LiveKit webhook rejected: %s", exc)
            raise AppError(ErrorCode.UNAUTHENTICATED, "Invalid webhook signature.") from exc
        kind = str(event.get("event") or "")
        raw_room = event.get("room")
        room_info: dict[str, Any] = raw_room if isinstance(raw_room, dict) else {}
        room_id = room_id_from_livekit(str(room_info.get("name") or ""))
        if room_id is None or kind not in (
            "participant_joined",
            "participant_left",
            "room_finished",
        ):
            return
        raw_participant = event.get("participant")
        participant: dict[str, Any] = raw_participant if isinstance(raw_participant, dict) else {}
        user_id: uuid.UUID | None
        try:
            user_id = uuid.UUID(str(participant.get("identity") or ""))
        except ValueError:
            user_id = None
        kick = False
        async with self._sessionmaker() as session, session.begin():
            room = await session.get(VoiceRoom, room_id, with_for_update=True)
            if room is None:
                return
            group_id = room.group_id
            if kind == "room_finished":
                if room.status == "live":
                    await self._close(session, room, reason="finished")
            elif user_id is not None and kind == "participant_joined":
                access = await groups.member_access(session, group_id, user_id, now=now)
                if room.status != "live" or access is None or not access.group_active:
                    kick = True  # ended here, or no longer a member: LiveKit should drop them
                else:
                    await self._arrived(session, room, user_id)
            elif user_id is not None:
                await session.execute(
                    update(VoiceRoomParticipant)
                    .where(
                        VoiceRoomParticipant.room_id == room_id,
                        VoiceRoomParticipant.user_id == user_id,
                        VoiceRoomParticipant.left_at.is_(None),
                    )
                    .values(left_at=now)
                )
                room.last_activity_at = now
        if kick and user_id is not None:
            await self._remove_from_livekit(room_id, user_id)
        if kind != "room_finished":
            await self._apply_seats(room_id)
        await self._announce(group_id, [room_id])

    async def member_gone(self, group_id: uuid.UUID, user_id: uuid.UUID) -> int:
        """Take someone who left (or was removed from) the group out of its rooms."""
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            rooms = list(
                await session.scalars(
                    select(VoiceRoomParticipant.room_id)
                    .join(VoiceRoom, VoiceRoom.id == VoiceRoomParticipant.room_id)
                    .where(
                        VoiceRoom.group_id == group_id,
                        VoiceRoom.status == "live",
                        VoiceRoomParticipant.user_id == user_id,
                        VoiceRoomParticipant.left_at.is_(None),
                    )
                )
            )
            if rooms:
                await session.execute(
                    update(VoiceRoomParticipant)
                    .where(
                        VoiceRoomParticipant.room_id.in_(rooms),
                        VoiceRoomParticipant.user_id == user_id,
                    )
                    .values(left_at=now)
                )
        for room_id in rooms:
            await self._remove_from_livekit(room_id, user_id)
            await self._apply_seats(room_id)  # their seat goes to the next in the queue
        await self._announce(group_id, rooms)
        return len(rooms)

    # ─────────────────────────────── helpers ───────────────────────────────

    async def _access(
        self, session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID
    ) -> groups.MemberAccess:
        access = await groups.member_access(session, group_id, user_id, now=self._clock.now())
        if access is None:
            raise _not_found()  # private groups and their rooms are invisible to non-members
        return access

    async def _room(
        self, session: AsyncSession, room_id: uuid.UUID, *, lock: bool = False
    ) -> VoiceRoom:
        room = await session.get(VoiceRoom, room_id, with_for_update=lock)
        if room is None:
            raise _not_found()
        return room

    async def _arrived(self, session: AsyncSession, room: VoiceRoom, user_id: uuid.UUID) -> None:
        now = self._clock.now()
        row = await session.get(VoiceRoomParticipant, (room.id, user_id))
        if row is None:
            session.add(
                VoiceRoomParticipant(room_id=room.id, user_id=user_id, joined_at=now, left_at=None)
            )
        elif row.left_at is not None:
            row.joined_at, row.left_at = now, None
        room.last_activity_at = now

    async def _close(self, session: AsyncSession, room: VoiceRoom, *, reason: str) -> None:
        now = self._clock.now()
        room.status, room.ended_reason, room.ended_at = "ended", reason, now
        await session.execute(
            update(VoiceRoomParticipant)
            .where(VoiceRoomParticipant.room_id == room.id, VoiceRoomParticipant.left_at.is_(None))
            .values(left_at=now)
        )

    async def _reconcile(self, room_id: uuid.UUID) -> bool:
        """Make who is in a live room match LiveKit, for webhooks that were lost or can't reach
        the API. Members LiveKit has are added, people it doesn't have are marked gone, and
        non-members are sent out. Whether anything changed; LiveKit being unreachable changes
        nothing."""
        if self._rooms is None:
            return False
        asked = self._clock.now()
        try:
            seen = await self._rooms.participants(livekit_room(room_id))
        except LiveKitError as exc:
            logger.warning("LiveKit participants not listed: %s", exc)
            return False
        kick: list[uuid.UUID] = []
        changed = False
        async with self._sessionmaker() as session, session.begin():
            room = await session.get(VoiceRoom, room_id, with_for_update=True)
            if room is None or room.status != "live":
                return False
            rows = (await self._present(session, [room_id])).get(room_id, [])
            here = {row.user_id for row in rows}
            for user_id in sorted(set(seen) - here):
                access = await groups.member_access(session, room.group_id, user_id, now=asked)
                if access is None or not access.group_active:
                    kick.append(user_id)
                else:
                    await self._arrived(session, room, user_id)
                    changed = True
            # Someone who arrived while LiveKit was being asked isn't gone.
            gone = [
                row.user_id for row in rows if row.user_id not in seen and row.joined_at <= asked
            ]
            if gone:
                await session.execute(
                    update(VoiceRoomParticipant)
                    .where(
                        VoiceRoomParticipant.room_id == room_id,
                        VoiceRoomParticipant.user_id.in_(gone),
                        VoiceRoomParticipant.left_at.is_(None),
                    )
                    .values(left_at=self._clock.now())
                )
                room.last_activity_at = self._clock.now()
                changed = True
        for user_id in kick:
            await self._remove_from_livekit(room_id, user_id)
        # Seats follow from who is here, so they don't change the room's list. Whoever's seat
        # changed hears it from LiveKit; announcing it would have every screen reload the room.
        await self._enforce_seats(room_id, seen)
        return changed

    async def _apply_seats(self, room_id: uuid.UUID) -> bool:
        """After someone came or went: make LiveKit's microphone permissions match the seats."""
        if self._rooms is None:
            return False
        try:
            seen = await self._rooms.participants(livekit_room(room_id))
        except LiveKitError as exc:
            logger.warning("LiveKit participants not listed: %s", exc)
            return False
        return await self._enforce_seats(room_id, seen)

    async def _enforce_seats(self, room_id: uuid.UUID, seen: Mapping[uuid.UUID, bool]) -> bool:
        """Give the microphone to the seated and take it from the queue, where LiveKit differs.
        Whether anyone's seat changed."""
        if self._rooms is None or not seen:
            return False
        async with self._sessionmaker() as session, session.begin():
            room = await session.get(VoiceRoom, room_id)
            if room is None or room.status != "live":
                return False
            seated, _ = await self._seating(session, room)
        changed = False
        for user_id, may_talk in seen.items():
            talk = user_id in seated
            if may_talk == talk:
                continue
            try:
                await self._rooms.set_can_speak(livekit_room(room_id), user_id, talk)
                changed = True
            except LiveKitError as exc:
                logger.warning("LiveKit seat not changed: %s", exc)
        return changed

    async def _listen_only(
        self, session: AsyncSession, group_id: uuid.UUID, user_ids: Sequence[uuid.UUID]
    ) -> set[uuid.UUID]:
        """Who among them may not talk here (restricted members)."""
        now = self._clock.now()
        quiet: set[uuid.UUID] = set()
        for user_id in user_ids:
            access = await groups.member_access(session, group_id, user_id, now=now)
            if access is None or not can_speak(restricted=access.restricted):
                quiet.add(user_id)
        return quiet

    async def _seating(
        self, session: AsyncSession, room: VoiceRoom
    ) -> tuple[list[uuid.UUID], list[uuid.UUID]]:
        present = [
            row.user_id for row in (await self._present(session, [room.id])).get(room.id, [])
        ]
        return seating(
            present, listen_only=await self._listen_only(session, room.group_id, present)
        )

    async def _still_in_use(self, room_id: uuid.UUID) -> bool:
        """Whether LiveKit has people in a room this API thinks is empty (a lost webhook)."""
        if self._rooms is None:
            return False
        try:
            return bool(await self._rooms.participants(livekit_room(room_id)))
        except LiveKitError as exc:
            logger.warning("LiveKit participants not listed: %s", exc)
            return False  # can't tell: the grace period has passed, so end it as before

    async def _sweep(self, session: AsyncSession, group_id: uuid.UUID) -> list[uuid.UUID]:
        """End the group's live rooms that have been empty for EMPTY_GRACE, once LiveKit agrees
        they're empty."""
        cutoff = self._clock.now() - EMPTY_GRACE
        present = (
            select(VoiceRoomParticipant.room_id)
            .where(VoiceRoomParticipant.left_at.is_(None))
            .scalar_subquery()
        )
        stale = list(
            await session.scalars(
                select(VoiceRoom)
                .where(
                    VoiceRoom.group_id == group_id,
                    VoiceRoom.status == "live",
                    VoiceRoom.last_activity_at < cutoff,
                    VoiceRoom.id.not_in(present),
                )
                .with_for_update(skip_locked=True)
            )
        )
        ended: list[uuid.UUID] = []
        for room in stale:
            if await self._still_in_use(room.id):
                # People are talking; the room screen's check will list them.
                room.last_activity_at = self._clock.now()
                continue
            await self._close(session, room, reason="empty")
            ended.append(room.id)
        return ended

    async def _present(
        self, session: AsyncSession, room_ids: Sequence[uuid.UUID]
    ) -> dict[uuid.UUID, list[VoiceRoomParticipant]]:
        rows = await session.scalars(
            select(VoiceRoomParticipant)
            .where(
                VoiceRoomParticipant.room_id.in_(list(room_ids)),
                VoiceRoomParticipant.left_at.is_(None),
            )
            .order_by(VoiceRoomParticipant.joined_at)
        )
        present: dict[uuid.UUID, list[VoiceRoomParticipant]] = {}
        for row in rows:
            present.setdefault(row.room_id, []).append(row)
        return present

    async def _out(
        self, session: AsyncSession, rooms: Sequence[VoiceRoom], viewer: uuid.UUID, role: str
    ) -> list[VoiceRoomOut]:
        present = await self._present(session, [r.id for r in rooms])
        people = {r.created_by for r in rooms if r.created_by} | {
            p.user_id for rows in present.values() for p in rows
        }
        users = await profiles.authors(session, list(people))
        seats: dict[uuid.UUID, list[uuid.UUID]] = {}
        for room in rooms:
            seats[room.id], _ = await self._seating(session, room)
        return [
            VoiceRoomOut(
                id=room.id,
                group_id=room.group_id,
                title=room.title,
                status=room.status,  # type: ignore[arg-type]
                created_by=(
                    profiles.user_summary(users[room.created_by])
                    if room.created_by in users
                    else None
                ),
                created_at=room.created_at,
                ended_at=room.ended_at,
                # The seated first, then the queue, each in the order they came in.
                participants=sorted(
                    (
                        VoiceRoomParticipantOut(
                            user=profiles.user_summary(users[p.user_id]),
                            joined_at=p.joined_at,
                            seated=p.user_id in seats[room.id],
                        )
                        for p in present.get(room.id, [])
                        if p.user_id in users
                    ),
                    key=lambda p: not p.seated,
                ),
                seats=SEATS,
                max_participants=MAX_PARTICIPANTS,
                can_end=room.status == "live"
                and can_end(role, is_creator=room.created_by == viewer),
            )
            for room in rooms
        ]

    async def _announce(self, group_id: uuid.UUID, room_ids: Sequence[uuid.UUID]) -> None:
        """Members' open screens refresh the rooms (docs/06); best effort, after commit."""
        if self._publish is None or not room_ids:
            return
        async with self._sessionmaker() as session:
            members = await groups.member_ids(session, group_id)
        for room_id in dict.fromkeys(room_ids):
            try:
                await self._publish(
                    members,
                    {
                        "type": UPDATED_FRAME,
                        "data": {"group_id": str(group_id), "room_id": str(room_id)},
                    },
                )
            except Exception:  # pragma: no cover - delivery is best effort
                logger.warning("voice room update not delivered", exc_info=True)

    async def _delete_livekit_room(self, room_id: uuid.UUID) -> None:
        if self._rooms is None:
            return
        try:
            await self._rooms.delete_room(livekit_room(room_id))
        except LiveKitError as exc:
            # LiveKit still closes it when empty, and the room is ended here already.
            logger.warning("LiveKit room not deleted: %s", exc)

    async def _remove_from_livekit(self, room_id: uuid.UUID, user_id: uuid.UUID) -> None:
        if self._rooms is None:
            return
        try:
            await self._rooms.remove_participant(livekit_room(room_id), user_id)
        except LiveKitError as exc:
            logger.warning("LiveKit participant not removed: %s", exc)


def subscribe(router: platform.EventRouter) -> None:
    for event in MEMBER_GONE_EVENTS:
        router.subscribe(event, queue="default", kind=MEMBER_GONE_JOB)


def make_handlers(service: VoiceRoomService) -> dict[str, platform.JobHandler]:
    async def member_gone(job: platform.Job) -> None:
        data = job.payload.get("data") or {}
        try:
            group_id = uuid.UUID(str(data.get("group_id")))
            user_id = uuid.UUID(str(data.get("user_id")))
        except ValueError:
            return
        await service.member_gone(group_id, user_id)

    return {MEMBER_GONE_JOB: member_gone}


async def purge_expired(session: AsyncSession) -> int:
    """Ended rooms and their participation RECORD_RETENTION after the room ended (daily,
    BL-1.18). Participation goes first in its own batch, so the cascade stays small."""
    expired = (VoiceRoom.status == "ended") & (
        VoiceRoom.ended_at < platform.ago(days=RECORD_RETENTION.days)
    )
    return await platform.delete_batch(
        session,
        VoiceRoomParticipant,
        VoiceRoomParticipant.room_id.in_(select(VoiceRoom.id).where(expired)),
    ) + await platform.delete_batch(session, VoiceRoom, expired)


async def export_user_data(
    session: AsyncSession, user_id: uuid.UUID
) -> dict[str, list[dict[str, object]]]:
    """Personal-data export (BL-6.03; AUTH-011): the rooms the user started and was in."""
    return {
        "voice_rooms_started": await platform.export_rows(
            session, VoiceRoom, VoiceRoom.created_by == user_id
        ),
        "voice_room_participation": await platform.export_rows(
            session, VoiceRoomParticipant, VoiceRoomParticipant.user_id == user_id
        ),
    }
