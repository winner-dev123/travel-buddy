"""Notification center (BL-1.16, NOTIF-001).

Notifications are created from domain events (outbox → job), never inline in the request that
caused them. ``notify`` skips self-notifications, types the recipient turned off for ``in_app`` and
actors in a block relationship with the recipient. Each row carries a dedupe key so redelivered
events and repeated actions (react, un-react, react again) notify once.

Reading hides notifications whose actor is now blocked either way, renders title and body in the
reader's locale and resolves the actor's current public identity.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Awaitable, Callable, Mapping, Sequence
from contextvars import ContextVar
from typing import Any

from sqlalchemy import and_, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.elements import ColumnElement

from app.core.pagination import CursorCodec, PageInfo
from app.modules.identity import service as identity
from app.modules.notifications import push
from app.modules.notifications.domain import BILLING_VARIANTS, moderation_variant, render
from app.modules.notifications.models import Notification
from app.modules.notifications.push import PushSender
from app.modules.notifications.schemas import NotificationOut, NotificationPage
from app.modules.platform import service as platform
from app.modules.profiles import service as profiles
from app.modules.trust_safety import service as trust_safety

logger = logging.getLogger(__name__)

JOB_KIND = "notifications.from_event"
# The notifications a job created, so they can be announced once its transaction commits.
_created: ContextVar[list[tuple[uuid.UUID, uuid.UUID]] | None] = ContextVar(
    "notifications_created", default=None
)
Publish = Callable[[Sequence[uuid.UUID], Mapping[str, Any]], Awaitable[None]]
PUSH_JOB = "notifications.push"


async def notify(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    kind: str,
    dedupe_key: str,
    actor_id: uuid.UUID | None = None,
    entity_type: str | None = None,
    entity_id: uuid.UUID | None = None,
    payload: Mapping[str, Any] | None = None,
) -> bool:
    """Create a notification unless suppressed; True when a new row was written."""
    if actor_id is not None and actor_id == user_id:
        return False
    if not await profiles.wants_notification(session, user_id, kind):
        return False
    if actor_id is not None and await trust_safety.is_blocked(session, user_id, actor_id):
        return False
    inserted = await session.execute(
        insert(Notification)
        .values(
            user_id=user_id,
            type=kind,
            actor_id=actor_id,
            entity_type=entity_type,
            entity_id=entity_id,
            payload=dict(payload or {}),
            dedupe_key=dedupe_key,
        )
        .on_conflict_do_nothing(index_elements=[Notification.user_id, Notification.dedupe_key])
        .returning(Notification.id)
    )
    created = inserted.first()
    if created is None:
        return False
    # Push is decided when the job runs (preferences, quiet hours, live devices; BL-3.06).
    await platform.enqueue(
        session,
        queue="default",
        kind=PUSH_JOB,
        payload={"notification_id": str(created[0])},
        dedupe_key=f"push:{created[0]}",
    )
    collected = _created.get()
    if collected is not None:
        collected.append((user_id, created[0]))
    return True


def _uuid(value: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value)) if value else None
    except ValueError:
        return None


async def _settle_connection_request(
    session: AsyncSession, *, recipient_id: uuid.UUID, request_id: uuid.UUID, withdrawn: bool
) -> None:
    """A connection request stopped asking for an answer: the recipient's notification
    disappears when the requester withdrew it, and counts as read once they answered."""
    asked = (Notification.user_id == recipient_id) & (
        Notification.dedupe_key == f"connection_request:{request_id}"
    )
    if withdrawn:
        await session.execute(delete(Notification).where(asked))
    else:
        await session.execute(
            update(Notification)
            .where(asked, Notification.read_at.is_(None))
            .values(read_at=func.now())
        )


async def notify_from_event(
    session: AsyncSession, event_type: str, event_id: str, data: Mapping[str, Any]
) -> bool:
    """Map one domain event to (at most) one notification."""
    if event_type in ("follow.requested", "follow.created"):
        follower, followee = _uuid(data.get("follower_id")), _uuid(data.get("followee_id"))
        if follower is None or followee is None:
            return False
        kind = "follow_request" if event_type == "follow.requested" else "new_follower"
        return await notify(
            session,
            user_id=followee,
            kind=kind,
            actor_id=follower,
            entity_type="user",
            entity_id=follower,
            dedupe_key=f"{kind}:{follower}",
        )
    if event_type in ("post.reacted", "post.commented"):
        post, owner = _uuid(data.get("post_id")), _uuid(data.get("post_author_id"))
        actor = _uuid(data.get("user_id") or data.get("author_id"))
        if post is None or owner is None or actor is None:
            return False
        if event_type == "post.reacted":
            return await notify(
                session,
                user_id=owner,
                kind="post_reaction",
                actor_id=actor,
                entity_type="post",
                entity_id=post,
                payload={"post_id": str(post), "reaction": data.get("reaction")},
                dedupe_key=f"post_reaction:{post}:{actor}",
            )
        return await notify(
            session,
            user_id=owner,
            kind="post_comment",
            actor_id=actor,
            entity_type="post",
            entity_id=post,
            payload={"post_id": str(post), "comment_id": data.get("comment_id")},
            dedupe_key=f"post_comment:{data.get('comment_id') or event_id}",
        )
    if event_type in ("connection.cancelled", "connection.declined", "connection.accepted"):
        recipient, request = _uuid(data.get("recipient_id")), _uuid(data.get("request_id"))
        if recipient is not None and request is not None:
            await _settle_connection_request(
                session,
                recipient_id=recipient,
                request_id=request,
                withdrawn=event_type == "connection.cancelled",
            )
        if event_type != "connection.accepted":
            return False
    if event_type in ("connection.requested", "connection.accepted"):
        requester, recipient = _uuid(data.get("requester_id")), _uuid(data.get("recipient_id"))
        if requester is None or recipient is None:
            return False
        requested = event_type == "connection.requested"
        to_user, actor = (recipient, requester) if requested else (requester, recipient)
        kind = "connection_request" if requested else "connection_accepted"
        return await notify(
            session,
            user_id=to_user,
            kind=kind,
            actor_id=actor,
            entity_type="user",
            entity_id=actor,
            payload={"request_id": data.get("request_id")},
            dedupe_key=f"{kind}:{data.get('request_id') or event_id}",
        )
    if event_type == "message.sent":
        return await _new_message(session, data)
    if event_type == "conversation.read":
        user, conversation = _uuid(data.get("user_id")), _uuid(data.get("conversation_id"))
        if user is None or conversation is None:
            return False
        await session.execute(
            update(Notification)
            .where(
                Notification.user_id == user,
                Notification.type == "new_message",
                Notification.entity_id == conversation,
                Notification.read_at.is_(None),
            )
            .values(read_at=func.now())
        )
        return False
    if event_type == "group.premium_notice":
        group = _uuid(data.get("group_id"))
        created = False
        for raw in data.get("recipient_ids") or []:
            recipient = _uuid(raw)
            if recipient is None or group is None:
                continue
            created |= await notify(
                session,
                user_id=recipient,
                kind="subscription_notice",
                entity_type="group",
                entity_id=group,
                payload={
                    "variant": data.get("variant"),
                    "group_name": data.get("group_name"),
                    "grace_until": data.get("grace_until"),
                },
                dedupe_key=f"{data.get('variant')}:{group}:{event_id}",
            )
        return created
    if event_type == "billing.notice":
        recipient = _uuid(data.get("user_id"))
        billing_variant = str(data.get("variant") or "")
        if recipient is None or billing_variant not in BILLING_VARIANTS:
            return False
        # Opens the traveller's subscription screen (no entity id needed).
        return await notify(
            session,
            user_id=recipient,
            kind="subscription_notice",
            entity_type="subscription",
            payload={"variant": billing_variant},
            dedupe_key=f"billing:{billing_variant}:{data.get('reference') or event_id}",
        )
    if event_type in CHALLENGE_VARIANTS:
        challenge = _uuid(data.get("challenge_id"))
        kind = "challenge_started" if event_type == "challenge.started" else "challenge_result"
        created = False
        for raw in data.get("recipient_ids") or []:
            recipient = _uuid(raw)
            if recipient is None or challenge is None:
                continue
            created |= await notify(
                session,
                user_id=recipient,
                kind=kind,
                entity_type="challenge",
                entity_id=challenge,
                payload={
                    "challenge_id": str(challenge),
                    "group_id": data.get("group_id"),
                    "title": data.get("title"),
                    "variant": CHALLENGE_VARIANTS[event_type],
                },
                dedupe_key=f"{kind}:{challenge}:{event_id}",
            )
        return created
    if event_type == "voice_room.started":
        room, actor = _uuid(data.get("room_id")), _uuid(data.get("actor_id"))
        created = False
        for raw in data.get("recipient_ids") or []:
            recipient = _uuid(raw)
            if recipient is None or room is None:
                continue
            created |= await notify(
                session,
                user_id=recipient,
                kind="voice_room_started",
                actor_id=actor,
                entity_type="voice_room",
                entity_id=room,
                payload={
                    "room_id": str(room),
                    "group_id": data.get("group_id"),
                    "group_name": data.get("group_name"),
                    "title": data.get("title"),
                },
                dedupe_key=f"voice_room_started:{room}",
            )
        return created
    if event_type == "wallet.coins_received":
        recipient, sender = _uuid(data.get("user_id")), _uuid(data.get("sender_id"))
        group = _uuid(data.get("group_id"))
        if recipient is None:
            return False
        # Opens the coins screen; the group is named in the text.
        return await notify(
            session,
            user_id=recipient,
            kind="coins_received",
            actor_id=sender,
            entity_type="group",
            entity_id=group,
            payload={
                "coins": int(data.get("coins") or 0),
                "group_id": data.get("group_id"),
                "group_name": data.get("group_name"),
                # A game prize (pay_prize) names the game instead of a sender's gift.
                **({"prize_title": data["prize_title"]} if "prize_title" in data else {}),
            },
            dedupe_key=f"coins_received:{data.get('transfer_id') or event_id}",
        )
    if event_type == "group.invited":
        group, invitation = _uuid(data.get("group_id")), _uuid(data.get("invitation_id"))
        inviter, invitee = _uuid(data.get("inviter_id")), _uuid(data.get("invitee_id"))
        if group is None or invitation is None or invitee is None:
            return False
        return await notify(
            session,
            user_id=invitee,
            kind="group_invitation",
            actor_id=inviter,
            # No entity: the group page is for members, so the app opens the Groups list (where
            # invitations are answered) by type; older apps just mark it read.
            payload={
                "group_id": str(group),
                "group_name": data.get("group_name"),
                "invitation_id": str(invitation),
            },
            dedupe_key=f"group_invitation:{invitation}",
        )
    if event_type == "group.join_requested":
        group, request = _uuid(data.get("group_id")), _uuid(data.get("request_id"))
        requester = _uuid(data.get("requester_id"))
        created = False
        for raw in data.get("recipient_ids") or []:
            recipient = _uuid(raw)
            if recipient is None or group is None or request is None:
                continue
            created |= await notify(
                session,
                user_id=recipient,
                kind="group_join_request",
                actor_id=requester,
                entity_type="group",
                entity_id=group,
                payload={
                    "variant": "requested",
                    "group_id": str(group),
                    "group_name": data.get("group_name"),
                    "request_id": str(request),
                },
                dedupe_key=f"group_join_request:{request}:requested",
            )
        return created
    if event_type == "group.join_request_reviewed":
        group, request = _uuid(data.get("group_id")), _uuid(data.get("request_id"))
        requester = _uuid(data.get("requester_id"))
        outcome = data.get("outcome")
        if group is None or request is None or requester is None:
            return False
        if outcome not in ("approved", "declined"):
            return False
        return await notify(
            session,
            user_id=requester,
            kind="group_join_request",
            entity_type="group",
            entity_id=group,
            payload={
                "variant": outcome,
                "group_id": str(group),
                "group_name": data.get("group_name"),
                "request_id": str(request),
            },
            dedupe_key=f"group_join_request:{request}:{outcome}",
        )
    if event_type == "identity.data_export_ready":
        user, request = _uuid(data.get("user_id")), _uuid(data.get("request_id"))
        if user is None or request is None:
            return False
        return await notify(
            session,
            user_id=user,
            kind="data_export_ready",
            entity_type="data_request",
            entity_id=request,
            payload={"request_id": str(request), "expires_at": data.get("expires_at")},
            dedupe_key=f"data_export_ready:{request}",
        )
    if event_type == "ai.generation_completed":
        user, generation = _uuid(data.get("user_id")), _uuid(data.get("generation_id"))
        if user is None or generation is None:
            return False
        return await notify(
            session,
            user_id=user,
            kind="ai_generation_ready",
            entity_type="ai_generation",
            entity_id=generation,
            payload={
                "generation_id": str(generation),
                "feature": data.get("feature"),
                "status": data.get("status"),
            },
            dedupe_key=f"ai_generation_ready:{generation}",
        )
    if event_type == "moderation.action_applied":
        affected = _uuid(data.get("user_id"))
        target_type = str(data.get("target_type"))
        variant = moderation_variant(str(data.get("action")), target_type)
        if affected is None or variant is None:
            return False
        target = _uuid(data.get("target_id"))
        return await notify(
            session,
            user_id=affected,
            kind="moderation_notice",
            entity_type=target_type,
            entity_id=target,
            payload={
                "variant": variant,
                "action": data.get("action"),
                "target_type": target_type,
                "target_id": str(target) if target else None,
                **(
                    {"restriction_kind": data["restriction_kind"]}
                    if data.get("restriction_kind")
                    else {}
                ),
            },
            dedupe_key=f"moderation:{data.get('action_id') or event_id}",
        )
    return False


async def _new_message(session: AsyncSession, data: Mapping[str, Any]) -> bool:
    """One unread ``new_message`` per conversation and recipient: later messages don't stack
    until the conversation is read. The sender listed who to notify (mute and level, DM-009);
    no message body is stored."""
    conversation, message = _uuid(data.get("conversation_id")), _uuid(data.get("message_id"))
    sender = _uuid(data.get("sender_id"))
    if conversation is None or message is None or sender is None:
        return False
    if data.get("kind") == "announcement":
        return await _group_announcement(session, data, conversation, message, sender)
    created = False
    for raw in data.get("notify_user_ids") or []:
        recipient = _uuid(raw)
        if recipient is None:
            continue
        pending = await session.scalar(
            select(func.count())
            .select_from(Notification)
            .where(
                Notification.user_id == recipient,
                Notification.type == "new_message",
                Notification.entity_id == conversation,
                Notification.read_at.is_(None),
            )
        )
        if pending:
            continue
        created |= await notify(
            session,
            user_id=recipient,
            kind="new_message",
            actor_id=sender,
            entity_type="conversation",
            entity_id=conversation,
            payload={
                "conversation_id": str(conversation),
                "seq": data.get("seq"),
                # A gift reads "sent you a gift" (DM-016), a voice message "sent you a voice
                # message" (DM-017); other kinds keep the generic text.
                **(
                    {"message_kind": data.get("kind")}
                    if data.get("kind") in ("gift", "voice")
                    else {}
                ),
            },
            dedupe_key=f"new_message:{message}",
        )
    return created


async def _group_announcement(
    session: AsyncSession,
    data: Mapping[str, Any],
    conversation: uuid.UUID,
    message: uuid.UUID,
    sender: uuid.UUID,
) -> bool:
    """GCHAT-003: one ``group_announcement`` per announcement and member, never collapsed into
    ``new_message``. The sender listed every member (chat mute and level don't apply);
    ``notify`` still honours the member's global preference for the type and blocks."""
    created = False
    for raw in data.get("notify_user_ids") or []:
        recipient = _uuid(raw)
        if recipient is None:
            continue
        created |= await notify(
            session,
            user_id=recipient,
            kind="group_announcement",
            actor_id=sender,
            entity_type="conversation",
            entity_id=conversation,
            payload={
                "conversation_id": str(conversation),
                "group_id": data.get("group_id"),
                "group_name": data.get("group_name"),
                "seq": data.get("seq"),
            },
            dedupe_key=f"group_announcement:{message}",
        )
    return created


CHALLENGE_VARIANTS = {
    "challenge.started": "started",
    "challenge.cancelled": "cancelled",
    "challenge.results_published": "published",
    "challenge.reward_issued": "reward_issued",
}

EVENTS = (
    "ai.generation_completed",
    "identity.data_export_ready",
    *CHALLENGE_VARIANTS,
    "voice_room.started",
    "wallet.coins_received",
    "group.invited",
    "group.join_requested",
    "group.join_request_reviewed",
    "group.premium_notice",
    "billing.notice",
    "message.sent",
    "conversation.read",
    "follow.requested",
    "follow.created",
    "post.reacted",
    "post.commented",
    "moderation.action_applied",
    "connection.requested",
    "connection.accepted",
    "connection.cancelled",
    "connection.declined",
)


def subscribe(router: platform.EventRouter) -> None:
    for event_type in EVENTS:
        router.subscribe(event_type, queue="default", kind=JOB_KIND)


def make_handlers(
    sessionmaker: async_sessionmaker[AsyncSession],
    *,
    push_sender: PushSender | None = None,
    push_cipher: identity.PushTokenCipher | None = None,
    publish: Publish | None = None,
) -> dict[str, platform.JobHandler]:
    async def handle(job: platform.Job) -> None:
        payload = job.payload
        created: list[tuple[uuid.UUID, uuid.UUID]] = []
        token = _created.set(created)
        try:
            async with sessionmaker() as session, session.begin():
                await notify_from_event(
                    session,
                    str(payload["event_type"]),
                    str(payload["event_id"]),
                    payload.get("data") or {},
                )
        finally:
            _created.reset(token)
        # Committed: tell the recipient's open apps right away (ADR-0033). Best effort; the
        # notification list is the record.
        if publish is not None:
            for user_id, notification_id in created:
                try:
                    await publish(
                        [user_id],
                        {
                            "type": "notification.new",
                            "data": {"notification_id": str(notification_id)},
                        },
                    )
                except Exception:  # pragma: no cover - the bus must never fail the job
                    logger.warning("notification_publish_failed", exc_info=True)

    handlers: dict[str, platform.JobHandler] = {JOB_KIND: handle}
    if push_cipher is not None:
        handlers[PUSH_JOB] = push.make_handler(sessionmaker, push_sender, push_cipher)
    return handlers


class NotificationService:
    def __init__(
        self, *, sessionmaker: async_sessionmaker[AsyncSession], cursors: CursorCodec
    ) -> None:
        self._sessionmaker = sessionmaker
        self._cursors = cursors

    @staticmethod
    async def _visible(session: AsyncSession, user_id: uuid.UUID) -> list[ColumnElement[bool]]:
        conditions: list[ColumnElement[bool]] = [Notification.user_id == user_id]
        hidden = await trust_safety.blocked_ids(session, user_id)
        if hidden:
            conditions.append(
                Notification.actor_id.is_(None) | Notification.actor_id.not_in(hidden)
            )
        return conditions

    async def list(
        self,
        user_id: uuid.UUID,
        *,
        unread_only: bool,
        cursor: str | None,
        limit: int,
        locale: str | None,
        exclude_types: Sequence[str] | None = None,
    ) -> NotificationPage:
        """Newest first, in ``locale`` (from Accept-Language) or else the user's UI locale;
        ``exclude_types`` leaves those kinds out."""
        excluded = sorted(set(exclude_types or ()))
        scope = f"notifications.{user_id}.{int(unread_only)}.{','.join(excluded)}"
        async with self._sessionmaker() as session:
            conditions = await self._visible(session, user_id)
            if excluded:
                conditions.append(Notification.type.not_in(excluded))
            if unread_only:
                conditions.append(Notification.read_at.is_(None))
            if cursor:
                position = self._cursors.decode(cursor, scope=scope)
                conditions.append(Notification.id < uuid.UUID(str(position["id"])))
            rows = list(
                (
                    await session.scalars(
                        select(Notification)
                        .where(and_(*conditions))
                        .order_by(Notification.id.desc())
                        .limit(limit + 1)
                    )
                ).all()
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            actors = await profiles.authors(
                session, [r.actor_id for r in rows if r.actor_id is not None]
            )
            locale = locale or await profiles.ui_locale(session, user_id)
        data = []
        for row in rows:
            actor = actors.get(row.actor_id) if row.actor_id else None
            title, body = render(
                row.type, row.payload, actor=actor.display_name if actor else None, locale=locale
            )
            data.append(
                NotificationOut(
                    id=row.id,
                    type=row.type,
                    actor=profiles.user_summary(actor) if actor else None,
                    entity_type=row.entity_type,
                    entity_id=row.entity_id,
                    title=title,
                    body=body,
                    data={k: v for k, v in row.payload.items() if k != "variant"},
                    read_at=row.read_at,
                    created_at=row.created_at,
                )
            )
        next_cursor = (
            self._cursors.encode({"id": str(rows[-1].id)}, scope=scope)
            if has_more and rows
            else None
        )
        return NotificationPage(
            data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more)
        )

    async def get(self, user_id: uuid.UUID, notification_id: uuid.UUID) -> NotificationOut | None:
        """One of the user's notifications as the list renders it, or None when it isn't theirs
        or its actor is now blocked (the realtime ``notification.new`` frame, ADR-0033)."""
        async with self._sessionmaker() as session:
            conditions = await self._visible(session, user_id)
            row = await session.scalar(
                select(Notification).where(and_(*conditions, Notification.id == notification_id))
            )
            if row is None:
                return None
            actors = await profiles.authors(session, [row.actor_id] if row.actor_id else [])
            locale = await profiles.ui_locale(session, user_id)
        actor = actors.get(row.actor_id) if row.actor_id else None
        title, body = render(
            row.type, row.payload, actor=actor.display_name if actor else None, locale=locale
        )
        return NotificationOut(
            id=row.id,
            type=row.type,
            actor=profiles.user_summary(actor) if actor else None,
            entity_type=row.entity_type,
            entity_id=row.entity_id,
            title=title,
            body=body,
            data={k: v for k, v in row.payload.items() if k != "variant"},
            read_at=row.read_at,
            created_at=row.created_at,
        )

    async def unread_count(
        self, user_id: uuid.UUID, *, exclude_types: Sequence[str] | None = None
    ) -> int:
        async with self._sessionmaker() as session:
            conditions = await self._visible(session, user_id)
            if exclude_types:
                conditions.append(Notification.type.not_in(set(exclude_types)))
            count = await session.scalar(
                select(func.count())
                .select_from(Notification)
                .where(and_(*conditions, Notification.read_at.is_(None)))
            )
        return int(count or 0)

    async def mark_read(self, user_id: uuid.UUID, ids: Sequence[uuid.UUID] | None) -> None:
        """Mark the given notifications (or all, when ``ids`` is None) as read. Unknown or other
        users' IDs are ignored, so the call is idempotent and reveals nothing."""
        condition = and_(Notification.user_id == user_id, Notification.read_at.is_(None))
        if ids is not None:
            condition = and_(condition, Notification.id.in_(set(ids)))
        async with self._sessionmaker() as session, session.begin():
            await session.execute(update(Notification).where(condition).values(read_at=func.now()))


async def purge_expired(session: AsyncSession) -> int:
    """Notifications are kept 90 days (docs/04 §14)."""
    return await platform.delete_batch(
        session, Notification, Notification.created_at < platform.ago(days=90)
    )


async def export_user_data(
    session: AsyncSession, user_id: uuid.UUID
) -> dict[str, list[dict[str, object]]]:
    """Personal-data export (BL-6.03; AUTH-011): what this module holds about the user."""
    return {
        "notifications": await platform.export_rows(
            session,
            Notification,
            Notification.user_id == user_id,
            exclude=("dedupe_key", "pushed_at"),
        ),
    }
