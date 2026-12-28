"""Travel companion groups (BL-3.07..3.10; GRP-001..013, docs/07 §5).

- Creating a group needs the ``groups.create`` entitlement and room under the owned-group quota,
  both checked server-side through billing. The creator becomes the owner; the group chat is
  created in the same transaction (GCHAT-001). Groups are private and invite-only unless the
  ``group_public_visibility`` and ``group_join_requests`` flags let owners open them (GRP-004,
  GRP-006).
- Joining never needs a subscription (GRP-008). Capacity is enforced under a row lock on the
  group, so concurrent joins never exceed it (GRP-012). Link invitations store only the token's
  hash; redemption locks the invitation and checks status, expiry, uses and capacity together.
- Permissions come from a fixed role matrix; moderation and role changes only reach lower ranks.
  After the owner's premium (and the admin grace) lapse, only inviting, approving and challenges
  stop; safety tools always work and data is never deleted (GRP-009, GRP-011).
- Members who leave or are removed lose the chat immediately (GCHAT-007).
"""

from __future__ import annotations

import base64
import hashlib
import secrets
import uuid
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError, ErrorCode, FieldError
from app.core.feature_flags import FeatureFlags, Flag, feature_disabled
from app.core.pagination import CursorCodec, PageInfo
from app.core.security.principal import Principal
from app.core.time import Clock
from app.modules.billing import service as billing
from app.modules.destinations import service as destinations
from app.modules.groups.domain import (
    DIRECT_INVITE_TTL,
    MAX_RESTRICTION,
    RANK,
    ROLE_PERMISSIONS,
    TRANSFER_TTL,
    GroupStatus,
    InvitationKind,
    InvitationStatus,
    JoinPolicy,
    JoinRequestStatus,
    MembershipStatus,
    Permission,
    Role,
    TransferStatus,
    Visibility,
    assignable,
    join_policy_problem,
    outranks,
    permissions,
)
from app.modules.groups.models import (
    GroupInvitation,
    GroupJoinRequest,
    GroupMembership,
    GroupOwnershipTransfer,
    GroupSettings,
    TravelGroup,
)
from app.modules.groups.schemas import (
    BuyCapacityRequest,
    CoinRewardOut,
    CoinRewardRequest,
    CreatedGroupInvitation,
    CreateGroupRequest,
    DirectInvitationRequest,
    GroupCard,
    GroupCardPage,
    GroupCreationCost,
    GroupInvitationOut,
    GroupInvitationPage,
    GroupInvitationPreview,
    GroupJoinRequestOut,
    GroupJoinRequestPage,
    GroupMemberOut,
    GroupMemberPage,
    GroupOut,
    GroupPage,
    GroupRoleList,
    GroupRoleOut,
    GroupSettingsOut,
    GroupSummary,
    LinkInvitationRequest,
    MyGroupMembership,
    MyJoinRequest,
    OwnershipTransferOut,
    UpdateGroupRequest,
    UpdateGroupSettingsRequest,
)
from app.modules.identity import service as identity
from app.modules.media import service as media
from app.modules.platform import service as platform
from app.modules.profiles import service as profiles
from app.modules.trust_safety import service as trust_safety
from app.modules.wallet import service as wallet

CREATE_ROUTE = "POST /v1/groups"
CAPACITY_ROUTE = "POST /v1/groups/{group_id}/capacity"
REWARD_ROUTE = "POST /v1/groups/{group_id}/coin-rewards"
_MEMBER = (MembershipStatus.ACTIVE, MembershipStatus.RESTRICTED)


class GroupChat(Protocol):
    """The group's chat room, provided by messaging (same layer; wired in main)."""

    async def create(
        self, session: AsyncSession, group_id: uuid.UUID, owner_id: uuid.UUID
    ) -> uuid.UUID: ...

    async def add_member(
        self,
        session: AsyncSession,
        conversation_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        from_join: bool,
    ) -> None: ...

    async def remove_member(
        self, session: AsyncSession, conversation_id: uuid.UUID, user_id: uuid.UUID
    ) -> None: ...


# Realtime delivery to users (the messaging bus, injected by main; best effort).
Publish = Callable[[Sequence[uuid.UUID], dict[str, Any]], Awaitable[None]]

# Posts an announcement as ``sender`` (permission already checked); returns the Message JSON.
# The last argument is the group's name, for the members' notification.
Announce = Callable[[Principal, uuid.UUID, uuid.UUID, str, bool, str], Awaitable[dict[str, Any]]]


@dataclass(frozen=True, slots=True)
class ChatPolicy:
    """What the group decides about one member's chat rights (read by messaging)."""

    restriction: str | None
    permissions: frozenset[str]
    title: str | None = None


def _not_found() -> AppError:
    return AppError(ErrorCode.NOT_FOUND, "Group not found.")


def _forbidden(message: str = "You can't do that in this group.") -> AppError:
    return AppError(ErrorCode.FORBIDDEN, message)


def _invalid(field: str, message: str) -> AppError:
    return AppError(
        ErrorCode.VALIDATION_FAILED,
        message,
        errors=[FieldError(field=field, code="invalid", message=message)],
    )


def _entitlement_required(feature: str = "members.invite") -> AppError:
    return AppError(
        ErrorCode.ENTITLEMENT_REQUIRED,
        "The group owner's premium has ended, so this isn't available right now.",
        extensions={"entitlement": feature},
    )


def _token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode("utf-8")).digest()


def _check_version(current: int, if_match: str | None) -> None:
    if if_match is None:
        raise AppError(
            ErrorCode.PRECONDITION_REQUIRED, "Send If-Match with the version you edited."
        )
    if if_match.strip().strip('"') != str(current):
        raise AppError(
            ErrorCode.PRECONDITION_FAILED, "Someone else changed this. Reload and try again."
        )


@dataclass(frozen=True, slots=True)
class _CreationCost:
    coins: int
    extra_group: bool
    allowed: bool
    owned: int
    included: int  # groups the plan includes
    limit: int  # the most groups one may own


@dataclass(slots=True)
class _Context:
    group: TravelGroup
    settings: GroupSettings
    membership: GroupMembership | None
    premium_active: bool
    premium_grace_until: datetime | None

    @property
    def role(self) -> Role | None:
        return Role(self.membership.role) if self.membership else None

    def permissions(self) -> frozenset[Permission]:
        if self.membership is None or self.membership.status not in _MEMBER:
            return frozenset()
        return permissions(
            Role(self.membership.role),
            members_can_invite=self.settings.members_can_invite,
            premium_active=self.premium_active,
        )


class GroupService:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        cursors: CursorCodec,
        chat: GroupChat,
        announce: Announce | None = None,
        public_site_url: str = "http://localhost:3000",
        publish: Publish | None = None,
        flags: FeatureFlags | None = None,
    ) -> None:
        self._flags = flags or FeatureFlags()
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._cursors = cursors
        self._chat = chat
        self._announce = announce
        self._site = public_site_url.rstrip("/")
        self._publish = publish

    async def _membership_changed(
        self,
        group: TravelGroup,
        user_id: uuid.UUID,
        change: str,
        *,
        role: str | None = None,
        restricted_until: datetime | None = None,
    ) -> None:
        """Tell the member's devices at once (docs/06 §12.2); access is already enforced."""
        if self._publish is None or group.conversation_id is None:
            return
        data: dict[str, Any] = {
            "conversation_id": str(group.conversation_id),
            "group_id": str(group.id),
            "user_id": str(user_id),
            "change": change,
            "effective_at": self._clock.now().isoformat(),
        }
        if role is not None:
            data["role"] = role
        if change in ("restricted", "unrestricted"):
            data["restricted_until"] = restricted_until.isoformat() if restricted_until else None
        try:
            await self._publish([user_id], {"type": "membership.changed", "data": data})
        except Exception:  # pragma: no cover - delivery is best effort
            return

    # ─────────────────────────────── loading ───────────────────────────────

    async def _context(
        self, session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID, *, lock: bool = False
    ) -> _Context:
        group = await session.get(TravelGroup, group_id, with_for_update=lock)
        if group is None:
            raise _not_found()
        membership = await session.scalar(
            select(GroupMembership).where(
                GroupMembership.group_id == group_id, GroupMembership.user_id == user_id
            )
        )
        if membership is not None and membership.status not in _MEMBER:
            membership = None
        if membership is None:
            raise _not_found()  # private groups are invisible to non-members
        settings = await session.get(GroupSettings, group_id)
        assert settings is not None
        await self._expire_restriction(membership)
        status = await billing.group_premium(session, group.owner_id, at=self._clock.now())
        return _Context(
            group, settings, membership, status.premium_features_active, status.grace_until
        )

    async def _expire_restriction(self, membership: GroupMembership) -> None:
        if (
            membership.status == MembershipStatus.RESTRICTED
            and membership.restricted_until is not None
            and membership.restricted_until <= self._clock.now()
        ):
            membership.status = MembershipStatus.ACTIVE
            membership.restricted_until = None

    async def _member_count(self, session: AsyncSession, group_id: uuid.UUID) -> int:
        return int(
            await session.scalar(
                select(func.count())
                .select_from(GroupMembership)
                .where(GroupMembership.group_id == group_id, GroupMembership.status.in_(_MEMBER))
            )
            or 0
        )

    async def _summaries(
        self, session: AsyncSession, groups: Sequence[TravelGroup], locale: str = "en"
    ) -> dict[uuid.UUID, GroupSummary]:
        if not groups:
            return {}
        places = await destinations.summaries_by_id(
            session, list({g.primary_destination_id for g in groups}), [locale]
        )
        covers = await media.refs(session, [g.cover_media_id for g in groups if g.cover_media_id])
        counted = await session.execute(
            select(GroupMembership.group_id, func.count())
            .where(
                GroupMembership.group_id.in_([g.id for g in groups]),
                GroupMembership.status.in_(_MEMBER),
            )
            .group_by(GroupMembership.group_id)
        )
        counts: dict[uuid.UUID, int] = {row[0]: int(row[1]) for row in counted.all()}
        return {
            g.id: GroupSummary(
                id=g.id,
                name=g.name,
                cover=covers.get(g.cover_media_id) if g.cover_media_id else None,
                primary_destination=places[g.primary_destination_id],
                start_date=g.start_date,
                end_date=g.end_date,
                member_count=int(counts.get(g.id, 0)),
            )
            for g in groups
            if g.primary_destination_id in places
        }

    async def _out(self, session: AsyncSession, context: _Context, locale: str = "en") -> GroupOut:
        group = context.group
        summary = (await self._summaries(session, [group], locale))[group.id]
        owners = await profiles.authors(session, [group.owner_id] if group.owner_id else [])
        owner = owners.get(group.owner_id) if group.owner_id else None
        membership = context.membership
        pending = None
        if membership is not None:
            row = await session.scalar(
                select(GroupOwnershipTransfer).where(
                    GroupOwnershipTransfer.group_id == group.id,
                    GroupOwnershipTransfer.status == TransferStatus.PENDING,
                    GroupOwnershipTransfer.expires_at > self._clock.now(),
                    or_(
                        GroupOwnershipTransfer.from_user_id == membership.user_id,
                        GroupOwnershipTransfer.to_user_id == membership.user_id,
                    ),
                )
            )
            pending = await self._transfer_out(session, row) if row is not None else None
        return GroupOut(
            id=group.id,
            name=group.name,
            description=group.description,
            cover=summary.cover,
            primary_destination=summary.primary_destination,
            trip_id=group.trip_id,
            start_date=group.start_date,
            end_date=group.end_date,
            visibility=group.visibility,  # type: ignore[arg-type]
            join_policy=group.join_policy,  # type: ignore[arg-type]
            member_capacity=group.member_capacity,
            capacity_limit=group.capacity_limit,
            member_count=summary.member_count,
            interests=list(group.interests),
            owner=profiles.user_summary(owner) if owner else None,
            status=group.status,  # type: ignore[arg-type]
            conversation_id=group.conversation_id,  # type: ignore[arg-type]
            premium_features_active=context.premium_active,
            premium_grace_until=context.premium_grace_until,
            my_membership=(
                MyGroupMembership(
                    role=membership.role,  # type: ignore[arg-type]
                    status=membership.status,  # type: ignore[arg-type]
                    permissions=sorted(p.value for p in context.permissions()),
                    restricted_until=membership.restricted_until,
                    joined_at=membership.joined_at,
                )
                if membership
                else None
            ),
            version=group.version,
            created_at=group.created_at,
            updated_at=group.updated_at,
            pending_transfer=pending,
        )

    async def _members_out(
        self, session: AsyncSession, rows: Sequence[GroupMembership]
    ) -> list[GroupMemberOut]:
        users = await profiles.authors(
            session,
            list({r.user_id for r in rows} | {r.invited_by for r in rows if r.invited_by}),
        )
        return [
            GroupMemberOut(
                group_id=r.group_id,
                user=profiles.user_summary(users[r.user_id]),
                role=r.role,  # type: ignore[arg-type]
                status=r.status,  # type: ignore[arg-type]
                joined_at=r.joined_at,
                restricted_until=r.restricted_until,
                invited_by=(
                    profiles.user_summary(users[r.invited_by])
                    if r.invited_by and r.invited_by in users
                    else None
                ),
            )
            for r in rows
            if r.user_id in users
        ]

    # ─────────────────────── public cards and join requests ───────────────────────
    # GRP-004: ``unlisted`` and ``public`` groups (behind ``group_public_visibility``) show a
    # limited card to people outside them; public ones are also listed on their destination.
    # GRP-006: ``request_to_join`` groups (behind ``group_join_requests``) take requests that
    # admins with ``members.approve`` review; approving needs the group's premium (docs/07 §5).

    def _check_access_settings(
        self, visibility: str, join_policy: str, *, changed: set[str]
    ) -> None:
        if (
            "visibility" in changed
            and visibility != Visibility.PRIVATE
            and not self._flags.is_enabled(Flag.GROUP_PUBLIC_VISIBILITY)
        ):
            raise feature_disabled(Flag.GROUP_PUBLIC_VISIBILITY)
        if (
            "join_policy" in changed
            and join_policy == JoinPolicy.REQUEST_TO_JOIN
            and not self._flags.is_enabled(Flag.GROUP_JOIN_REQUESTS)
        ):
            raise feature_disabled(Flag.GROUP_JOIN_REQUESTS)
        problem = join_policy_problem(visibility, join_policy)
        if problem is not None:
            raise _invalid("/join_policy", problem)

    async def _shown_to_outsiders(
        self, session: AsyncSession, group: TravelGroup, viewer: uuid.UUID | None
    ) -> bool:
        """Public and unlisted groups show their card to non-members, unless the group is
        suspended or a block stands between the viewer and the owner (either way)."""
        if not self._flags.is_enabled(Flag.GROUP_PUBLIC_VISIBILITY):
            return False
        if group.visibility == Visibility.PRIVATE or group.status == GroupStatus.SUSPENDED:
            return False
        return not (
            viewer is not None
            and group.owner_id is not None
            and await trust_safety.is_blocked(session, viewer, group.owner_id)
        )

    async def _cards(
        self, session: AsyncSession, groups: Sequence[TravelGroup], viewer: uuid.UUID | None
    ) -> list[GroupCard]:
        summaries = await self._summaries(session, groups)
        ids = [g.id for g in groups]
        member_of: set[uuid.UUID] = set()
        pending: dict[uuid.UUID, GroupJoinRequest] = {}
        if viewer is not None and ids:
            member_of = set(
                await session.scalars(
                    select(GroupMembership.group_id).where(
                        GroupMembership.user_id == viewer,
                        GroupMembership.group_id.in_(ids),
                        GroupMembership.status.in_(_MEMBER),
                    )
                )
            )
            pending = {
                r.group_id: r
                for r in await session.scalars(
                    select(GroupJoinRequest).where(
                        GroupJoinRequest.user_id == viewer,
                        GroupJoinRequest.group_id.in_(ids),
                        GroupJoinRequest.status == JoinRequestStatus.PENDING,
                    )
                )
            }
        cards = []
        for g in groups:
            summary = summaries.get(g.id)
            if summary is None:
                continue
            mine = pending.get(g.id)
            cards.append(
                GroupCard(
                    id=g.id,
                    name=g.name,
                    description=g.description,
                    cover=summary.cover,
                    primary_destination=summary.primary_destination,
                    start_date=g.start_date,
                    end_date=g.end_date,
                    visibility=g.visibility,  # type: ignore[arg-type]
                    join_policy=g.join_policy,  # type: ignore[arg-type]
                    member_count=summary.member_count,
                    member_capacity=g.member_capacity,
                    interests=list(g.interests),
                    status=g.status,  # type: ignore[arg-type]
                    is_member=g.id in member_of,
                    my_join_request=(
                        MyJoinRequest(id=mine.id, status=mine.status, created_at=mine.created_at)  # type: ignore[arg-type]
                        if mine is not None
                        else None
                    ),
                )
            )
        return cards

    async def card(self, viewer: uuid.UUID | None, group_id: uuid.UUID) -> GroupCard:
        """A group's public card: members always see it; others only for public and unlisted
        groups (private groups stay invisible: 404)."""
        async with self._sessionmaker() as session:
            group = await session.get(TravelGroup, group_id)
            if group is None:
                raise _not_found()
            member = viewer is not None and await is_group_member(session, group_id, viewer)
            if not member and not await self._shown_to_outsiders(session, group, viewer):
                raise _not_found()
            [out] = await self._cards(session, [group], viewer)
            return out

    async def discover(
        self,
        viewer: uuid.UUID | None,
        destination_id: uuid.UUID,
        *,
        cursor: str | None,
        limit: int,
    ) -> GroupCardPage:
        """Active public groups for one destination whose trip hasn't ended, newest first;
        groups owned by someone in a block with the viewer are left out."""
        scope = f"destination-groups.{destination_id}"
        today = self._clock.now().date()
        conditions = [
            TravelGroup.primary_destination_id == destination_id,
            TravelGroup.visibility == Visibility.PUBLIC,
            TravelGroup.status == GroupStatus.ACTIVE,
            or_(TravelGroup.end_date.is_(None), TravelGroup.end_date >= today),
        ]
        if cursor:
            position = self._cursors.decode(cursor, scope=scope)
            conditions.append(TravelGroup.id < uuid.UUID(str(position["id"])))
        async with self._sessionmaker() as session:
            if not await destinations.is_active(session, destination_id):
                raise AppError(ErrorCode.NOT_FOUND, "Destination not found.")
            if viewer is not None:
                hidden = await trust_safety.blocked_ids(session, viewer)
                if hidden:
                    conditions.append(
                        or_(TravelGroup.owner_id.is_(None), TravelGroup.owner_id.not_in(hidden))
                    )
            rows = list(
                await session.scalars(
                    select(TravelGroup)
                    .where(*conditions)
                    .order_by(TravelGroup.id.desc())
                    .limit(limit + 1)
                )
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            data = await self._cards(session, rows, viewer)
        next_cursor = (
            self._cursors.encode({"id": str(rows[-1].id)}, scope=scope)
            if has_more and rows
            else None
        )
        return GroupCardPage(data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more))

    async def _join_requests_out(
        self, session: AsyncSession, rows: Sequence[GroupJoinRequest]
    ) -> list[GroupJoinRequestOut]:
        users = await profiles.authors(session, list({r.user_id for r in rows}))
        return [
            GroupJoinRequestOut(
                id=r.id,
                group_id=r.group_id,
                user=profiles.user_summary(users[r.user_id]),
                message=r.message,
                status=r.status,  # type: ignore[arg-type]
                created_at=r.created_at,
                reviewed_at=r.reviewed_at,
            )
            for r in rows
            if r.user_id in users
        ]

    @staticmethod
    def _may_review(context: _Context) -> bool:
        """``members.approve`` by role; approving itself also needs the group's premium."""
        role = context.role
        return role is not None and Permission.MEMBERS_APPROVE in permissions(
            role, members_can_invite=False, premium_active=True
        )

    async def join_requests(
        self, user_id: uuid.UUID, group_id: uuid.UUID, *, cursor: str | None, limit: int
    ) -> GroupJoinRequestPage:
        """Pending requests, oldest first, with each requester's public profile. People in a
        block with the reviewer are left out."""
        scope = f"group-join-requests.{group_id}"
        async with self._sessionmaker() as session:
            context = await self._context(session, group_id, user_id)
            if not self._may_review(context):
                raise _forbidden()
            conditions = [
                GroupJoinRequest.group_id == group_id,
                GroupJoinRequest.status == JoinRequestStatus.PENDING,
            ]
            hidden = await trust_safety.blocked_ids(session, user_id)
            if hidden:
                conditions.append(GroupJoinRequest.user_id.not_in(hidden))
            if cursor:
                position = self._cursors.decode(cursor, scope=scope)
                conditions.append(GroupJoinRequest.id > uuid.UUID(str(position["id"])))
            rows = list(
                await session.scalars(
                    select(GroupJoinRequest)
                    .where(*conditions)
                    .order_by(GroupJoinRequest.id)
                    .limit(limit + 1)
                )
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            data = await self._join_requests_out(session, rows)
        next_cursor = (
            self._cursors.encode({"id": str(rows[-1].id)}, scope=scope)
            if has_more and rows
            else None
        )
        return GroupJoinRequestPage(
            data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more)
        )

    async def request_to_join(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        message: str | None,
        *,
        idempotency_key: uuid.UUID,
    ) -> GroupJoinRequestOut:
        """Ask to join a public or unlisted ``request_to_join`` group (joining stays free,
        GRP-008). The note reaches strangers, so it goes through the message filter and the
        new-account link limit, like a connection note (SAFE-005, SAFE-006)."""
        note = (message or "").strip() or None
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            replay = await platform.idempotency.claim(
                session,
                user_id=user_id,
                key=idempotency_key,
                route=f"POST /v1/groups/{group_id}/join-requests",
                payload={"message": note},
            )
            if replay is not None:
                return GroupJoinRequestOut.model_validate(replay.body)
            group = await session.get(TravelGroup, group_id, with_for_update=True)
            if group is None or not await self._shown_to_outsiders(session, group, user_id):
                raise _not_found()
            if await is_group_member(session, group_id, user_id):
                raise AppError(ErrorCode.CONFLICT, "You're already in this group.")
            if group.join_policy != JoinPolicy.REQUEST_TO_JOIN:
                raise _forbidden("This group takes members by invitation only.")
            if group.status != GroupStatus.ACTIVE:
                raise AppError(ErrorCode.CONFLICT, "This group isn't taking new members.")
            await trust_safety.ensure_not_restricted(
                session,
                user_id,
                "connection_requests_limited",
                message="Requests are limited on your account right now.",
            )
            if note is not None:
                if await trust_safety.note_filtered_term(session, note) is not None:
                    text = "This message can't be sent. Keep it friendly."
                    raise AppError(
                        ErrorCode.VALIDATION_FAILED,
                        text,
                        errors=[
                            FieldError(field="/message", code="message_filtered", message=text)
                        ],
                    )
                trust_safety.ensure_link_allowance(
                    note,
                    account_created_at=await identity.account_created_at(session, user_id),
                    now=now,
                    field="/message",
                )
            waiting = await session.scalar(
                select(GroupJoinRequest.id).where(
                    GroupJoinRequest.group_id == group_id,
                    GroupJoinRequest.user_id == user_id,
                    GroupJoinRequest.status == JoinRequestStatus.PENDING,
                )
            )
            if waiting is not None:
                raise AppError(ErrorCode.CONFLICT, "You already asked to join this group.")
            if await self._member_count(session, group_id) >= group.member_capacity:
                raise AppError(ErrorCode.GROUP_CAPACITY_REACHED, "This group is full.")
            row = GroupJoinRequest(group_id=group_id, user_id=user_id, message=note)
            session.add(row)
            await session.flush()
            await session.refresh(row)
            reviewers = list(
                await session.scalars(
                    select(GroupMembership.user_id).where(
                        GroupMembership.group_id == group_id,
                        GroupMembership.status.in_(_MEMBER),
                        GroupMembership.role.in_([Role.OWNER, Role.ADMIN]),
                    )
                )
            )
            platform.record_event(
                session,
                aggregate_type="group",
                aggregate_id=group_id,
                event_type="group.join_requested",
                payload={
                    "group_id": str(group_id),
                    "group_name": group.name,
                    "request_id": str(row.id),
                    "requester_id": str(user_id),
                    "recipient_ids": [str(u) for u in reviewers],
                },
            )
            [out] = await self._join_requests_out(session, [row])
            await platform.idempotency.complete(
                session,
                user_id=user_id,
                key=idempotency_key,
                status=201,
                body=out.model_dump(mode="json"),
            )
        return out

    async def cancel_join_request(
        self, user_id: uuid.UUID, group_id: uuid.UUID, join_request_id: uuid.UUID
    ) -> None:
        """The requester withdraws a pending request (idempotent)."""
        async with self._sessionmaker() as session, session.begin():
            row = await session.get(GroupJoinRequest, join_request_id, with_for_update=True)
            if row is None or row.group_id != group_id or row.user_id != user_id:
                raise AppError(ErrorCode.NOT_FOUND, "Join request not found.")
            if row.status == JoinRequestStatus.CANCELLED:
                return
            if row.status != JoinRequestStatus.PENDING:
                raise AppError(ErrorCode.CONFLICT, "This request was already answered.")
            row.status = JoinRequestStatus.CANCELLED
            row.reviewed_at = self._clock.now()

    async def review_join_request(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        join_request_id: uuid.UUID,
        *,
        approve: bool,
    ) -> GroupMemberOut | None:
        """Approve (membership under the group row lock, so capacity holds, GRP-012) or decline.
        The requester is told either way, without naming who reviewed it."""
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id, lock=True)
            if not self._may_review(context):
                raise _forbidden()
            row = await session.get(GroupJoinRequest, join_request_id, with_for_update=True)
            if (
                row is None
                or row.group_id != group_id
                or await trust_safety.is_blocked(session, user_id, row.user_id)
            ):
                raise AppError(ErrorCode.NOT_FOUND, "Join request not found.")
            if row.status != JoinRequestStatus.PENDING:
                raise AppError(ErrorCode.CONFLICT, "This request was already answered.")
            group = context.group
            membership: GroupMembership | None = None
            if approve:
                if Permission.MEMBERS_APPROVE not in context.permissions():
                    raise _entitlement_required(Permission.MEMBERS_APPROVE.value)
                if not await identity.is_active(session, row.user_id):
                    raise AppError(ErrorCode.NOT_FOUND, "Join request not found.")
                membership, _ = await self._join(
                    session, group, context.settings, row.user_id, invited_by=user_id
                )
            row.status = JoinRequestStatus.APPROVED if approve else JoinRequestStatus.REJECTED
            row.reviewed_by = user_id
            row.reviewed_at = now
            platform.record_event(
                session,
                aggregate_type="group",
                aggregate_id=group_id,
                event_type="group.join_request_reviewed",
                payload={
                    "group_id": str(group_id),
                    "group_name": group.name,
                    "request_id": str(row.id),
                    "requester_id": str(row.user_id),
                    "reviewer_id": str(user_id),
                    "outcome": "approved" if approve else "declined",
                },
            )
            out = (await self._members_out(session, [membership]))[0] if membership else None
            requester = row.user_id
        if approve:
            await self._membership_changed(group, requester, "joined", role=Role.MEMBER.value)
        return out

    # ─────────────────────────────── groups ───────────────────────────────

    async def create(
        self, principal: Principal, request: CreateGroupRequest, *, idempotency_key: uuid.UUID
    ) -> GroupOut:
        me, now = principal.user_id, self._clock.now()
        self._check_access_settings(
            request.visibility, request.join_policy, changed={"visibility", "join_policy"}
        )
        async with self._sessionmaker() as session, session.begin():
            replay = await platform.idempotency.claim(
                session,
                user_id=me,
                key=idempotency_key,
                route=CREATE_ROUTE,
                payload=request.model_dump(mode="json"),
            )
            if replay is not None:
                return GroupOut.model_validate(replay.body)
            if not await billing.has(session, me, billing.Feature.GROUPS_CREATE, at=now):
                raise AppError(
                    ErrorCode.ENTITLEMENT_REQUIRED,
                    "Creating groups is a premium feature.",
                    extensions={"entitlement": billing.Feature.GROUPS_CREATE.value},
                )
            cost = await self._creation_cost(session, me, now)
            if not cost.allowed:
                raise AppError(
                    ErrorCode.QUOTA_EXCEEDED,
                    f"You can own up to {cost.limit} active groups. Archive or transfer one first.",
                    status=409,
                )
            wallet.require_quote(request.coin_cost, cost.coins)
            if not await destinations.is_active(session, request.primary_destination_id):
                raise _invalid("/primary_destination_id", "Pick a destination from the list.")
            if request.cover_media_id is not None and request.cover_media_id not in (
                await media.usable_ids(session, me, [request.cover_media_id], "group_cover")
            ):
                raise _invalid("/cover_media_id", "Upload the cover image first.")
            group = TravelGroup(
                name=request.name.strip(),
                description=(request.description or "").strip() or None,
                cover_media_id=request.cover_media_id,
                primary_destination_id=request.primary_destination_id,
                trip_id=request.trip_id,
                start_date=request.start_date,
                end_date=request.end_date,
                visibility=request.visibility,
                join_policy=request.join_policy,
                member_capacity=request.member_capacity,
                interests=[i.strip().lower() for i in request.interests if i.strip()],
                owner_id=me,
                created_by=me,
            )
            session.add(group)
            await session.flush()
            settings = GroupSettings(group_id=group.id)
            membership = GroupMembership(group_id=group.id, user_id=me, role=Role.OWNER)
            session.add_all([settings, membership])
            group.conversation_id = await self._chat.create(session, group.id, me)
            await session.flush()
            await session.refresh(group)
            await session.refresh(settings)
            await session.refresh(membership)
            if cost.coins > 0:
                await wallet.spend(
                    session,
                    me,
                    cost.coins,
                    wallet.EntryKind.GROUP_CREATE,
                    now=now,
                    reference=str(group.id),
                    group_id=group.id,
                )
            platform.record_event(
                session,
                aggregate_type="group",
                aggregate_id=group.id,
                event_type="group.created",
                payload={"group_id": str(group.id), "owner_id": str(me)},
            )
            status = await billing.group_premium(session, me, at=now)
            out = await self._out(
                session,
                _Context(
                    group, settings, membership, status.premium_features_active, status.grace_until
                ),
            )
            await platform.idempotency.complete(
                session,
                user_id=me,
                key=idempotency_key,
                status=201,
                body=out.model_dump(mode="json"),
            )
        return out

    async def _creation_cost(
        self, session: AsyncSession, user_id: uuid.UUID, now: datetime
    ) -> _CreationCost:
        """Premium includes some groups; with coins on, each new group costs a fee and groups
        past the included ones an extra charge, up to a ceiling (ADR-0042)."""
        owned = int(await owned_active_groups(session, user_id) or 0)
        included = await billing.quota_limit(session, user_id, billing.Quota.GROUPS_OWNED, at=now)
        if not self._flags.is_enabled(Flag.COINS):
            return _CreationCost(0, False, owned < included, owned, included, included)
        prices = await wallet.current_prices(session)
        ceiling = max(prices.max_owned_groups, included)
        cost = wallet.creation_cost(prices, owned=owned, included=included)
        if cost is None:
            return _CreationCost(0, False, False, owned, included, ceiling)
        return _CreationCost(cost.coins, cost.extra_group, True, owned, included, ceiling)

    async def creation_cost(self, user_id: uuid.UUID) -> GroupCreationCost:
        """The price to show before creating a group (sent back as ``coin_cost``)."""
        async with self._sessionmaker() as session:
            cost = await self._creation_cost(session, user_id, self._clock.now())
            balance = await wallet.balance_of(session, user_id)
        return GroupCreationCost(
            coins=cost.coins,
            extra_group=cost.extra_group,
            allowed=cost.allowed,
            balance=balance,
            owned=cost.owned,
            included=cost.included,
        )

    async def buy_capacity(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        request: BuyCapacityRequest,
        *,
        idempotency_key: uuid.UUID,
    ) -> GroupOut:
        """More seats than the free 50, paid in coins by whoever raises them (ADR-0042)."""
        if not self._flags.is_enabled(Flag.COINS):
            raise feature_disabled(Flag.COINS)
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            replay = await platform.idempotency.claim(
                session,
                user_id=user_id,
                key=idempotency_key,
                route=CAPACITY_ROUTE,
                payload={"group_id": str(group_id), **request.model_dump(mode="json")},
            )
            if replay is not None:
                return GroupOut.model_validate(replay.body)
            context = await self._context(session, group_id, user_id, lock=True)
            if Permission.GROUP_EDIT not in context.permissions():
                raise _forbidden()
            if not context.premium_active:
                raise _entitlement_required("groups.create")
            group = context.group
            if group.status != GroupStatus.ACTIVE:
                raise AppError(ErrorCode.CONFLICT, "This group isn't active.")
            prices = await wallet.current_prices(session)
            cost = wallet.capacity_cost(
                prices, current_limit=group.capacity_limit, wanted=request.member_capacity
            )
            if cost is None:
                raise _invalid(
                    "/member_capacity", f"A group can have up to {prices.max_capacity} seats."
                )
            if request.member_capacity < await self._member_count(session, group.id):
                raise _invalid("/member_capacity", "The group already has more members than that.")
            wallet.require_quote(request.coin_cost, cost.coins)
            if cost.coins > 0:
                await wallet.spend(
                    session,
                    user_id,
                    cost.coins,
                    wallet.EntryKind.GROUP_CAPACITY,
                    now=now,
                    group_id=group.id,
                    note=f"{group.capacity_limit}→{cost.new_limit}",
                )
            group.capacity_limit = cost.new_limit
            group.member_capacity = request.member_capacity
            group.version += 1
            await session.flush()
            await session.refresh(group)
            out = await self._out(session, context)
            await platform.idempotency.complete(
                session,
                user_id=user_id,
                key=idempotency_key,
                status=200,
                body=out.model_dump(mode="json"),
            )
        return out

    async def reward_member(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        request: CoinRewardRequest,
        *,
        idempotency_key: uuid.UUID,
    ) -> CoinRewardOut:
        """An organizer sends their own coins to a member, as thanks or a prize (ADR-0042)."""
        if not self._flags.is_enabled(Flag.COINS):
            raise feature_disabled(Flag.COINS)
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            replay = await platform.idempotency.claim(
                session,
                user_id=user_id,
                key=idempotency_key,
                route=REWARD_ROUTE,
                payload={"group_id": str(group_id), **request.model_dump(mode="json")},
            )
            if replay is not None:
                return CoinRewardOut.model_validate(replay.body)
            context = await self._context(session, group_id, user_id)
            if Permission.COINS_REWARD not in context.permissions():
                raise _forbidden()
            if context.group.status != GroupStatus.ACTIVE:
                raise AppError(ErrorCode.CONFLICT, "This group isn't active.")
            recipient = await session.scalar(
                select(GroupMembership).where(
                    GroupMembership.group_id == group_id,
                    GroupMembership.user_id == request.recipient_id,
                    GroupMembership.status.in_(_MEMBER),
                )
            )
            if recipient is None:
                raise AppError(ErrorCode.NOT_FOUND, "That person isn't in this group.")
            if await trust_safety.is_blocked(session, user_id, request.recipient_id):
                raise AppError(
                    ErrorCode.BLOCKED_RELATIONSHIP, "You can't send coins to this person."
                )
            transfer_id, balance = await wallet.transfer(
                session,
                sender_id=user_id,
                recipient_id=request.recipient_id,
                coins=request.coins,
                group_id=group_id,
                note=request.note,
                now=now,
                group_name=context.group.name,
            )
            out = CoinRewardOut(
                transfer_id=transfer_id,
                recipient_id=request.recipient_id,
                coins=request.coins,
                balance=balance,
            )
            await platform.idempotency.complete(
                session,
                user_id=user_id,
                key=idempotency_key,
                status=201,
                body=out.model_dump(mode="json"),
            )
        return out

    async def list_mine(
        self, user_id: uuid.UUID, *, role: str | None, cursor: str | None, limit: int
    ) -> GroupPage:
        scope = f"groups.{user_id}.{role or 'all'}"
        conditions = [GroupMembership.user_id == user_id, GroupMembership.status.in_(_MEMBER)]
        if role:
            conditions.append(GroupMembership.role == role)
        if cursor:
            position = self._cursors.decode(cursor, scope=scope)
            conditions.append(TravelGroup.id < uuid.UUID(str(position["id"])))
        async with self._sessionmaker() as session:
            ids = list(
                await session.scalars(
                    select(TravelGroup.id)
                    .join(GroupMembership, GroupMembership.group_id == TravelGroup.id)
                    .where(*conditions)
                    .order_by(TravelGroup.id.desc())
                    .limit(limit + 1)
                )
            )
            has_more = len(ids) > limit
            ids = ids[:limit]
            data = [
                await self._out(session, await self._context(session, gid, user_id)) for gid in ids
            ]
        next_cursor = (
            self._cursors.encode({"id": str(ids[-1])}, scope=scope) if has_more and ids else None
        )
        return GroupPage(data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more))

    async def get(self, user_id: uuid.UUID, group_id: uuid.UUID) -> GroupOut:
        async with self._sessionmaker() as session:
            context = await self._context(session, group_id, user_id)
            return await self._out(session, context)

    async def update(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        request: UpdateGroupRequest,
        *,
        if_match: str | None,
    ) -> GroupOut:
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id, lock=True)
            if Permission.GROUP_EDIT not in context.permissions():
                raise _forbidden()
            group = context.group
            _check_version(group.version, if_match)
            changes = request.model_dump(exclude_unset=True)
            self._check_access_settings(
                changes.get("visibility", group.visibility),
                changes.get("join_policy", group.join_policy),
                changed=set(changes),
            )
            capacity = changes.get("member_capacity")
            if (
                capacity is not None
                and capacity > group.member_capacity
                and not context.premium_active
            ):
                raise _entitlement_required("groups.create")
            if capacity is not None and capacity > group.capacity_limit:
                raise _invalid(
                    "/member_capacity",
                    f"The group has {group.capacity_limit} seats. Unlock more seats first.",
                )
            if capacity is not None and capacity < await self._member_count(session, group.id):
                raise _invalid("/member_capacity", "The group already has more members than that.")
            if "primary_destination_id" in changes and not await destinations.is_active(
                session, changes["primary_destination_id"]
            ):
                raise _invalid("/primary_destination_id", "Pick a destination from the list.")
            if changes.get("cover_media_id") and changes["cover_media_id"] not in (
                await media.usable_ids(session, user_id, [changes["cover_media_id"]], "group_cover")
            ):
                raise _invalid("/cover_media_id", "Upload the cover image first.")
            start = changes.get("start_date", group.start_date)
            end = changes.get("end_date", group.end_date)
            if start and end and start > end:
                raise _invalid("/end_date", "The end date must be on or after the start date.")
            for field, value in changes.items():
                if field == "interests":
                    value = [i.strip().lower() for i in value if i.strip()]
                setattr(group, field, value)
            group.version += 1
            if (
                group.visibility == Visibility.PRIVATE
                or group.join_policy != JoinPolicy.REQUEST_TO_JOIN
            ):
                await self._close_join_requests(session, group.id)
            await session.flush()
            await session.refresh(group)
            return await self._out(session, context)

    async def _close_join_requests(
        self, session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID | None = None
    ) -> None:
        """Pending requests lapse when the group stops taking them (or the person got in by an
        invitation)."""
        conditions = [
            GroupJoinRequest.group_id == group_id,
            GroupJoinRequest.status == JoinRequestStatus.PENDING,
        ]
        if user_id is not None:
            conditions.append(GroupJoinRequest.user_id == user_id)
        await session.execute(
            update(GroupJoinRequest)
            .where(*conditions)
            .values(status=JoinRequestStatus.CANCELLED, reviewed_at=func.now())
        )

    async def archive(self, user_id: uuid.UUID, group_id: uuid.UUID) -> GroupOut:
        """Owner only; data stays and chat turns read-only (GRP-011)."""
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id, lock=True)
            if context.role is not Role.OWNER:
                raise _forbidden("Only the owner can archive the group.")
            group = context.group
            if group.status != GroupStatus.ARCHIVED:
                group.status = GroupStatus.ARCHIVED
                group.archived_at = self._clock.now()
                group.version += 1
                await session.execute(
                    update(GroupInvitation)
                    .where(
                        GroupInvitation.group_id == group.id,
                        GroupInvitation.status == InvitationStatus.ACTIVE,
                    )
                    .values(
                        status=InvitationStatus.REVOKED, revoked_at=func.now(), revoked_by=user_id
                    )
                )
                await self._close_join_requests(session, group.id)
                await session.flush()
                await session.refresh(group)
            return await self._out(session, context)

    # ─────────────────────────────── settings and roles ───────────────────────────────

    @staticmethod
    def _settings_out(row: GroupSettings) -> GroupSettingsOut:
        return GroupSettingsOut(
            members_can_invite=row.members_can_invite,
            chat_mode=row.chat_mode,  # type: ignore[arg-type]
            new_member_history=row.new_member_history,  # type: ignore[arg-type]
            challenge_defaults=dict(row.challenge_defaults or {}),
            version=row.version,
        )

    async def get_settings(self, user_id: uuid.UUID, group_id: uuid.UUID) -> GroupSettingsOut:
        async with self._sessionmaker() as session:
            context = await self._context(session, group_id, user_id)
            return self._settings_out(context.settings)

    async def update_settings(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        request: UpdateGroupSettingsRequest,
        *,
        if_match: str | None,
    ) -> GroupSettingsOut:
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id, lock=True)
            if Permission.GROUP_EDIT not in context.permissions():
                raise _forbidden()
            settings = context.settings
            _check_version(settings.version, if_match)
            for field, value in request.model_dump(exclude_unset=True, exclude_none=True).items():
                setattr(settings, field, value)
            settings.version += 1
            await session.flush()
            await session.refresh(settings)
            return self._settings_out(settings)

    @staticmethod
    def roles() -> GroupRoleList:
        return GroupRoleList(
            data=[
                GroupRoleOut(
                    key=role.value,
                    rank=RANK[role],
                    permissions=sorted(p.value for p in ROLE_PERMISSIONS[role]),
                    is_system=True,
                )
                for role in sorted(Role, key=lambda r: -RANK[r])
            ]
        )

    async def check_member(self, user_id: uuid.UUID, group_id: uuid.UUID) -> None:
        async with self._sessionmaker() as session:
            await self._context(session, group_id, user_id)

    # ─────────────────────────────── members ───────────────────────────────

    async def members(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        *,
        status: str | None,
        cursor: str | None,
        limit: int,
    ) -> GroupMemberPage:
        scope = f"group-members.{group_id}.{status or 'current'}"
        async with self._sessionmaker() as session:
            context = await self._context(session, group_id, user_id)
            statuses = [status] if status else list(_MEMBER)
            if status in (MembershipStatus.REMOVED, MembershipStatus.LEFT) and (
                Permission.MEMBERS_REMOVE not in context.permissions()
            ):
                raise _forbidden()
            conditions = [
                GroupMembership.group_id == group_id,
                GroupMembership.status.in_(statuses),
            ]
            if cursor:
                position = self._cursors.decode(cursor, scope=scope)
                conditions.append(GroupMembership.id > uuid.UUID(str(position["id"])))
            rows = list(
                await session.scalars(
                    select(GroupMembership)
                    .where(*conditions)
                    .order_by(GroupMembership.id)
                    .limit(limit + 1)
                )
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            data = await self._members_out(session, rows)
        next_cursor = (
            self._cursors.encode({"id": str(rows[-1].id)}, scope=scope)
            if has_more and rows
            else None
        )
        return GroupMemberPage(data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more))

    async def _target(
        self, session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID
    ) -> GroupMembership:
        target = await session.scalar(
            select(GroupMembership)
            .where(GroupMembership.group_id == group_id, GroupMembership.user_id == user_id)
            .with_for_update()
        )
        if target is None or target.status not in _MEMBER:
            raise AppError(ErrorCode.NOT_FOUND, "Member not found.")
        return target

    async def change_role(
        self, actor_id: uuid.UUID, group_id: uuid.UUID, user_id: uuid.UUID, role: str
    ) -> GroupMemberOut:
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, actor_id, lock=True)
            actor = context.role
            assert actor is not None
            if Permission.ROLES_ASSIGN not in context.permissions():
                raise _forbidden()
            target = await self._target(session, group_id, user_id)
            new_role = Role(role)
            if (
                actor_id == user_id
                or not outranks(actor, Role(target.role))
                or not assignable(actor, new_role)
            ):
                raise _forbidden("You can only assign roles below your own.")
            target.role = new_role
            await session.flush()
            [out] = await self._members_out(session, [target])
            group = context.group
        await self._membership_changed(group, user_id, "role_changed", role=new_role.value)
        return out

    async def remove_member(
        self, actor_id: uuid.UUID, group_id: uuid.UUID, user_id: uuid.UUID, *, reason: str | None
    ) -> None:
        """Safety tool: never paywalled (GRP-009); the chat goes with it at once (GCHAT-007)."""
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, actor_id, lock=True)
            actor = context.role
            assert actor is not None
            if Permission.MEMBERS_REMOVE not in context.permissions():
                raise _forbidden()
            target = await self._target(session, group_id, user_id)
            if actor_id == user_id or not outranks(actor, Role(target.role)):
                raise _forbidden("You can only remove members below your role.")
            target.status = MembershipStatus.REMOVED
            target.removed_by = actor_id
            target.removed_at = self._clock.now()
            target.removal_reason = reason
            await self._chat.remove_member(session, context.group.conversation_id, user_id)  # type: ignore[arg-type]
            await trust_safety.record_action(
                session,
                target_type="user",
                target_id=user_id,
                action="remove_member",
                reason_code=reason or "group_moderation",
                notes=None,
                actor_id=actor_id,
                report_id=None,
                expires_at=None,
                group_id=group_id,
            )
            platform.record_event(
                session,
                aggregate_type="group",
                aggregate_id=group_id,
                event_type="group.member_removed",
                payload={"group_id": str(group_id), "user_id": str(user_id)},
            )
            group = context.group
        await self._membership_changed(group, user_id, "removed")

    async def restrict(
        self,
        actor_id: uuid.UUID,
        group_id: uuid.UUID,
        user_id: uuid.UUID,
        *,
        until: datetime | None,
        reason: str | None,
    ) -> GroupMemberOut | None:
        """Restricted members read but can't send (GCHAT-004); ``until=None`` lifts it."""
        now = self._clock.now()
        if until is not None and not (now < until <= now + MAX_RESTRICTION):
            raise _invalid("/until", "Restrict for up to 30 days from now.")
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, actor_id, lock=True)
            actor = context.role
            assert actor is not None
            if Permission.MEMBERS_RESTRICT not in context.permissions():
                raise _forbidden()
            target = await self._target(session, group_id, user_id)
            if actor_id == user_id or not outranks(actor, Role(target.role)):
                raise _forbidden("You can only restrict members below your role.")
            target.status = MembershipStatus.RESTRICTED if until else MembershipStatus.ACTIVE
            target.restricted_until = until
            if until is not None:
                await trust_safety.record_action(
                    session,
                    target_type="user",
                    target_id=user_id,
                    action="restrict",
                    reason_code=reason or "group_moderation",
                    notes=None,
                    actor_id=actor_id,
                    report_id=None,
                    expires_at=until,
                    restriction_kind="messaging_limited",
                    group_id=group_id,
                )
            await session.flush()
            [out] = await self._members_out(session, [target])
            group = context.group
        await self._membership_changed(
            group, user_id, "restricted" if until else "unrestricted", restricted_until=until
        )
        return out if until else None

    async def leave(self, user_id: uuid.UUID, group_id: uuid.UUID) -> None:
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id, lock=True)
            if context.role is Role.OWNER:
                raise AppError(ErrorCode.CONFLICT, "Transfer ownership before leaving your group.")
            membership = context.membership
            assert membership is not None
            membership.status = MembershipStatus.LEFT
            membership.removed_at = self._clock.now()
            await self._chat.remove_member(session, context.group.conversation_id, user_id)  # type: ignore[arg-type]
            platform.record_event(
                session,
                aggregate_type="group",
                aggregate_id=group_id,
                event_type="group.member_left",
                payload={"group_id": str(group_id), "user_id": str(user_id)},
            )
            group = context.group
        await self._membership_changed(group, user_id, "left")

    async def _join(
        self,
        session: AsyncSession,
        group: TravelGroup,
        settings: GroupSettings,
        user_id: uuid.UUID,
        *,
        invited_by: uuid.UUID | None,
    ) -> tuple[GroupMembership, bool]:
        """Add a member under the group row lock (capacity, GRP-012). Returns (row, joined)."""
        existing = await session.scalar(
            select(GroupMembership)
            .where(GroupMembership.group_id == group.id, GroupMembership.user_id == user_id)
            .with_for_update()
        )
        if existing is not None and existing.status in _MEMBER:
            return existing, False
        if group.status != GroupStatus.ACTIVE:
            raise AppError(
                ErrorCode.INVITATION_INVALID, "This group isn't accepting members.", status=409
            )
        if await self._member_count(session, group.id) >= group.member_capacity:
            raise AppError(ErrorCode.GROUP_CAPACITY_REACHED, "This group is full.")
        if existing is not None:  # rejoining after leaving or removal (by a new invitation)
            existing.status = MembershipStatus.ACTIVE
            existing.role = Role.MEMBER
            existing.joined_at = self._clock.now()
            existing.invited_by = invited_by
            existing.removed_at = existing.removed_by = existing.removal_reason = None
            existing.restricted_until = None
            membership = existing
        else:
            membership = GroupMembership(
                group_id=group.id, user_id=user_id, role=Role.MEMBER, invited_by=invited_by
            )
            session.add(membership)
        await session.flush()
        await session.refresh(membership)
        await self._chat.add_member(
            session,
            group.conversation_id,  # type: ignore[arg-type]
            user_id,
            from_join=settings.new_member_history == "from_join",
        )
        platform.record_event(
            session,
            aggregate_type="group",
            aggregate_id=group.id,
            event_type="group.member_joined",
            payload={"group_id": str(group.id), "user_id": str(user_id)},
        )
        return membership, True

    # ─────────────────────────────── invitations ───────────────────────────────

    async def _invitations_out(
        self, session: AsyncSession, rows: Sequence[GroupInvitation]
    ) -> list[GroupInvitationOut]:
        groups = (
            list(
                await session.scalars(
                    select(TravelGroup).where(TravelGroup.id.in_({r.group_id for r in rows}))
                )
            )
            if rows
            else []
        )
        summaries = await self._summaries(session, groups)
        users = await profiles.authors(
            session,
            list({u for r in rows for u in (r.invitee_user_id, r.created_by) if u}),
        )
        now = self._clock.now()
        out = []
        for r in rows:
            if r.group_id not in summaries:
                continue
            status = r.status
            if status == InvitationStatus.ACTIVE and r.expires_at <= now:
                status = InvitationStatus.EXPIRED
            out.append(
                GroupInvitationOut(
                    id=r.id,
                    group=summaries[r.group_id],
                    kind=r.kind,  # type: ignore[arg-type]
                    invitee=profiles.user_summary(users[r.invitee_user_id])
                    if r.invitee_user_id in users
                    else None,
                    created_by=profiles.user_summary(users[r.created_by])
                    if r.created_by in users
                    else None,
                    max_uses=r.max_uses,
                    use_count=r.use_count,
                    expires_at=r.expires_at,
                    status=status,  # type: ignore[arg-type]
                    created_at=r.created_at,
                )
            )
        return out

    async def invite(
        self,
        user_id: uuid.UUID,
        group_id: uuid.UUID,
        request: DirectInvitationRequest | LinkInvitationRequest,
    ) -> CreatedGroupInvitation:
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id, lock=True)
            if context.group.status != GroupStatus.ACTIVE:
                raise AppError(ErrorCode.CONFLICT, "This group is archived.")
            role = context.role
            assert role is not None
            allowed = permissions(
                role, members_can_invite=context.settings.members_can_invite, premium_active=True
            )
            if Permission.MEMBERS_INVITE not in allowed:
                raise _forbidden("Only admins can invite to this group.")
            if Permission.MEMBERS_INVITE not in context.permissions():
                raise _entitlement_required()
            token: str | None = None
            if isinstance(request, DirectInvitationRequest):
                invitee = request.invitee_user_id
                if invitee == user_id or not await identity.is_active(session, invitee):
                    raise AppError(ErrorCode.NOT_FOUND, "Traveller not found.")
                if await trust_safety.is_blocked(session, user_id, invitee):
                    raise AppError(ErrorCode.NOT_FOUND, "Traveller not found.")
                member = await session.scalar(
                    select(GroupMembership.status).where(
                        GroupMembership.group_id == group_id, GroupMembership.user_id == invitee
                    )
                )
                if member in _MEMBER:
                    raise AppError(ErrorCode.CONFLICT, "They're already in the group.")
                await session.execute(
                    update(GroupInvitation)
                    .where(
                        GroupInvitation.group_id == group_id,
                        GroupInvitation.invitee_user_id == invitee,
                        GroupInvitation.status == InvitationStatus.ACTIVE,
                    )
                    .values(
                        status=InvitationStatus.REVOKED, revoked_at=func.now(), revoked_by=user_id
                    )
                )
                row = GroupInvitation(
                    group_id=group_id,
                    kind=InvitationKind.DIRECT,
                    invitee_user_id=invitee,
                    created_by=user_id,
                    max_uses=1,
                    expires_at=now + DIRECT_INVITE_TTL,
                )
            else:
                token = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
                row = GroupInvitation(
                    group_id=group_id,
                    kind=InvitationKind.LINK,
                    token_hash=_token_hash(token),
                    created_by=user_id,
                    max_uses=request.max_uses,
                    expires_at=now + timedelta(hours=request.expires_in_hours),
                )
            session.add(row)
            await session.flush()
            await session.refresh(row)
            if row.kind == InvitationKind.DIRECT:
                platform.record_event(
                    session,
                    aggregate_type="group",
                    aggregate_id=group_id,
                    event_type="group.invited",
                    payload={
                        "group_id": str(group_id),
                        "invitation_id": str(row.id),
                        "inviter_id": str(user_id),
                        "invitee_id": str(row.invitee_user_id),
                        "group_name": context.group.name,
                    },
                )
            [out] = await self._invitations_out(session, [row])
        return CreatedGroupInvitation(
            invitation=out,
            token=token,
            url=f"{self._site}/invite#t={token}" if token else None,
        )

    async def group_invitations(
        self, user_id: uuid.UUID, group_id: uuid.UUID, *, cursor: str | None, limit: int
    ) -> GroupInvitationPage:
        scope = f"group-invitations.{group_id}"
        async with self._sessionmaker() as session:
            context = await self._context(session, group_id, user_id)
            role = context.role
            assert role is not None
            if Permission.MEMBERS_INVITE not in permissions(
                role, members_can_invite=False, premium_active=True
            ):
                raise _forbidden()
            conditions = [GroupInvitation.group_id == group_id]
            if cursor:
                position = self._cursors.decode(cursor, scope=scope)
                conditions.append(GroupInvitation.id < uuid.UUID(str(position["id"])))
            rows = list(
                await session.scalars(
                    select(GroupInvitation)
                    .where(*conditions)
                    .order_by(GroupInvitation.id.desc())
                    .limit(limit + 1)
                )
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            data = await self._invitations_out(session, rows)
        next_cursor = (
            self._cursors.encode({"id": str(rows[-1].id)}, scope=scope)
            if has_more and rows
            else None
        )
        return GroupInvitationPage(
            data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more)
        )

    async def revoke_invitation(
        self, user_id: uuid.UUID, group_id: uuid.UUID, invitation_id: uuid.UUID
    ) -> None:
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id)
            row = await session.get(GroupInvitation, invitation_id, with_for_update=True)
            if row is None or row.group_id != group_id:
                raise AppError(ErrorCode.NOT_FOUND, "Invitation not found.")
            role = context.role
            assert role is not None
            admin = Permission.MEMBERS_INVITE in permissions(
                role, members_can_invite=False, premium_active=True
            )
            if not admin and row.created_by != user_id:
                raise _forbidden()
            if row.status == InvitationStatus.ACTIVE:
                row.status = InvitationStatus.REVOKED
                row.revoked_at = self._clock.now()
                row.revoked_by = user_id

    async def my_invitations(
        self, user_id: uuid.UUID, *, cursor: str | None, limit: int
    ) -> GroupInvitationPage:
        scope = f"my-group-invitations.{user_id}"
        conditions = [
            GroupInvitation.invitee_user_id == user_id,
            GroupInvitation.status == InvitationStatus.ACTIVE,
            GroupInvitation.expires_at > func.now(),
        ]
        async with self._sessionmaker() as session:
            hidden = await trust_safety.blocked_ids(session, user_id)
            if hidden:
                conditions.append(
                    or_(
                        GroupInvitation.created_by.is_(None),
                        GroupInvitation.created_by.not_in(hidden),
                    )
                )
            if cursor:
                position = self._cursors.decode(cursor, scope=scope)
                conditions.append(GroupInvitation.id < uuid.UUID(str(position["id"])))
            rows = list(
                await session.scalars(
                    select(GroupInvitation)
                    .where(*conditions)
                    .order_by(GroupInvitation.id.desc())
                    .limit(limit + 1)
                )
            )
            has_more = len(rows) > limit
            rows = rows[:limit]
            data = await self._invitations_out(session, rows)
        next_cursor = (
            self._cursors.encode({"id": str(rows[-1].id)}, scope=scope)
            if has_more and rows
            else None
        )
        return GroupInvitationPage(
            data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more)
        )

    async def respond(
        self, user_id: uuid.UUID, invitation_id: uuid.UUID, *, accept: bool
    ) -> GroupMemberOut | None:
        """Accept or decline a direct invitation (joining is free, GRP-008)."""
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            row = await session.get(GroupInvitation, invitation_id, with_for_update=True)
            if row is None or row.invitee_user_id != user_id:
                raise AppError(ErrorCode.NOT_FOUND, "Invitation not found.")
            if row.status != InvitationStatus.ACTIVE or row.expires_at <= now:
                raise AppError(
                    ErrorCode.INVITATION_INVALID, "This invitation is no longer valid.", status=409
                )
            if not accept:
                row.status = InvitationStatus.DECLINED
                return None
            group = await session.get(TravelGroup, row.group_id, with_for_update=True)
            settings = await session.get(GroupSettings, row.group_id)
            assert group is not None
            assert settings is not None
            membership, _ = await self._join(
                session, group, settings, user_id, invited_by=row.created_by
            )
            await self._close_join_requests(session, group.id, user_id)
            row.status = InvitationStatus.ACCEPTED
            row.use_count = 1
            [out] = await self._members_out(session, [membership])
            return out

    async def _link(self, session: AsyncSession, token: str, *, lock: bool) -> GroupInvitation:
        query = select(GroupInvitation).where(
            GroupInvitation.token_hash == _token_hash(token),
            GroupInvitation.kind == InvitationKind.LINK,
        )
        row = await session.scalar(query.with_for_update() if lock else query)
        if (
            row is None
            or row.status != InvitationStatus.ACTIVE
            or row.expires_at <= self._clock.now()
            or row.use_count >= row.max_uses
        ):
            # Unknown, expired, revoked or exhausted: deliberately indistinguishable.
            raise AppError(
                ErrorCode.INVITATION_INVALID, "This invitation link isn't valid.", status=409
            )
        return row

    async def preview(self, user_id: uuid.UUID, token: str) -> GroupInvitationPreview:
        async with self._sessionmaker() as session:
            row = await self._link(session, token, lock=False)
            group = await session.get(TravelGroup, row.group_id)
            assert group is not None
            if group.status != GroupStatus.ACTIVE:
                raise AppError(
                    ErrorCode.INVITATION_INVALID, "This invitation link isn't valid.", status=409
                )
            summary = (await self._summaries(session, [group]))[group.id]
            inviter = None
            if row.created_by:
                found = (await profiles.authors(session, [row.created_by])).get(row.created_by)
                inviter = profiles.user_summary(found) if found else None
            member = await session.scalar(
                select(GroupMembership.status).where(
                    GroupMembership.group_id == group.id, GroupMembership.user_id == user_id
                )
            )
            return GroupInvitationPreview(
                group=summary,
                inviter=inviter,
                expires_at=row.expires_at,
                is_member=member in _MEMBER,
            )

    async def redeem(self, user_id: uuid.UUID, token: str) -> GroupMemberOut:
        """Lock the invitation, then check status, expiry, uses and capacity together (T-GRP-02)."""
        async with self._sessionmaker() as session, session.begin():
            row = await self._link(session, token, lock=True)
            group = await session.get(TravelGroup, row.group_id, with_for_update=True)
            settings = await session.get(GroupSettings, row.group_id)
            assert group is not None
            assert settings is not None
            if row.created_by and await trust_safety.is_blocked(session, user_id, row.created_by):
                raise AppError(
                    ErrorCode.INVITATION_INVALID, "This invitation link isn't valid.", status=409
                )
            membership, joined = await self._join(
                session, group, settings, user_id, invited_by=row.created_by
            )
            if joined:  # already a member: no use consumed
                await self._close_join_requests(session, group.id, user_id)
                row.use_count += 1
                if row.use_count >= row.max_uses:
                    row.status = InvitationStatus.EXHAUSTED
            [out] = await self._members_out(session, [membership])
            return out

    # ─────────────────────────────── ownership ───────────────────────────────

    async def _transfer_out(
        self, session: AsyncSession, row: GroupOwnershipTransfer
    ) -> OwnershipTransferOut:
        users = await profiles.authors(session, [row.from_user_id, row.to_user_id])
        return OwnershipTransferOut(
            id=row.id,
            group_id=row.group_id,
            from_user=profiles.user_summary(users[row.from_user_id]),
            to_user=profiles.user_summary(users[row.to_user_id]),
            status=row.status,  # type: ignore[arg-type]
            created_at=row.created_at,
            expires_at=row.expires_at,
            responded_at=row.responded_at,
        )

    async def offer_transfer(
        self, user_id: uuid.UUID, group_id: uuid.UUID, to_user_id: uuid.UUID
    ) -> OwnershipTransferOut:
        """Always allowed for the owner, even after a lapse (docs/07 §5)."""
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            context = await self._context(session, group_id, user_id, lock=True)
            if context.role is not Role.OWNER:
                raise _forbidden("Only the owner can transfer the group.")
            target = await session.scalar(
                select(GroupMembership).where(
                    GroupMembership.group_id == group_id,
                    GroupMembership.user_id == to_user_id,
                    GroupMembership.status.in_(_MEMBER),
                )
            )
            if target is None or to_user_id == user_id:
                raise AppError(ErrorCode.NOT_FOUND, "Member not found.")
            await session.execute(
                update(GroupOwnershipTransfer)
                .where(
                    GroupOwnershipTransfer.group_id == group_id,
                    GroupOwnershipTransfer.status == TransferStatus.PENDING,
                )
                .values(status=TransferStatus.CANCELLED, responded_at=func.now())
            )
            row = GroupOwnershipTransfer(
                group_id=group_id,
                from_user_id=user_id,
                to_user_id=to_user_id,
                expires_at=now + TRANSFER_TTL,
            )
            session.add(row)
            await session.flush()
            await session.refresh(row)
            return await self._transfer_out(session, row)

    async def answer_transfer(
        self, user_id: uuid.UUID, group_id: uuid.UUID, transfer_id: uuid.UUID, action: str
    ) -> OwnershipTransferOut:
        now = self._clock.now()
        async with self._sessionmaker() as session, session.begin():
            group = await session.get(TravelGroup, group_id, with_for_update=True)
            row = await session.get(GroupOwnershipTransfer, transfer_id, with_for_update=True)
            if group is None or row is None or row.group_id != group_id:
                raise AppError(ErrorCode.NOT_FOUND, "Transfer not found.")
            party = row.from_user_id if action == "cancel" else row.to_user_id
            if party != user_id:
                raise AppError(ErrorCode.NOT_FOUND, "Transfer not found.")
            if row.status != TransferStatus.PENDING or row.expires_at <= now:
                raise AppError(ErrorCode.CONFLICT, "This transfer is no longer pending.")
            row.responded_at = now
            if action == "accept":
                old = await self._target(session, group_id, row.from_user_id)
                new = await self._target(session, group_id, row.to_user_id)
                old.role = Role.ADMIN
                await session.flush()  # one owner at a time (partial unique index)
                new.role = Role.OWNER
                group.owner_id = row.to_user_id
                group.version += 1
                row.status = TransferStatus.ACCEPTED
                platform.record_event(
                    session,
                    aggregate_type="group",
                    aggregate_id=group_id,
                    event_type="group.ownership_transferred",
                    payload={
                        "group_id": str(group_id),
                        "from_user_id": str(row.from_user_id),
                        "to_user_id": str(row.to_user_id),
                    },
                )
            else:
                row.status = (
                    TransferStatus.DECLINED if action == "decline" else TransferStatus.CANCELLED
                )
            await session.flush()
            return await self._transfer_out(session, row)

    # ─────────────────────────────── announcements ───────────────────────────────

    async def announce(
        self,
        principal: Principal,
        group_id: uuid.UUID,
        *,
        client_message_id: uuid.UUID,
        body: str,
        pin: bool,
    ) -> dict[str, Any]:
        async with self._sessionmaker() as session:
            context = await self._context(session, group_id, principal.user_id)
            if Permission.ANNOUNCEMENTS_POST not in context.permissions():
                raise _forbidden("Only admins can post announcements.")
            if context.group.status != GroupStatus.ACTIVE:
                raise AppError(ErrorCode.CONFLICT, "This group is archived.")
            conversation_id = context.group.conversation_id
            group_name = context.group.name
        if self._announce is None or conversation_id is None:
            raise AppError(ErrorCode.SERVICE_UNAVAILABLE, "Announcements aren't available.")
        return await self._announce(
            principal, conversation_id, client_message_id, body, pin, group_name
        )


# ─────────────────────────────── for other modules ───────────────────────────────


async def chat_policy(
    session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID, *, now: datetime
) -> ChatPolicy:
    """Send rights and chat permissions of one member (GCHAT-002/003/004), for messaging."""
    group = await session.get(TravelGroup, group_id)
    membership = await session.scalar(
        select(GroupMembership).where(
            GroupMembership.group_id == group_id, GroupMembership.user_id == user_id
        )
    )
    if group is None or membership is None or membership.status not in _MEMBER:
        return ChatPolicy(restriction="member_restricted", permissions=frozenset(), title=None)
    settings = await session.get(GroupSettings, group_id)
    status = await billing.group_premium(session, group.owner_id, at=now)
    role = Role(membership.role)
    granted = permissions(
        role,
        members_can_invite=bool(settings and settings.members_can_invite),
        premium_active=status.premium_features_active,
    )
    restriction: str | None = None
    if group.status != GroupStatus.ACTIVE:
        restriction = "archived"
    elif membership.status == MembershipStatus.RESTRICTED and (
        membership.restricted_until is None or membership.restricted_until > now
    ):
        restriction = "member_restricted"
    elif (
        settings is not None
        and settings.chat_mode == "admins_only"
        and RANK[role] < RANK[Role.ADMIN]
    ):
        restriction = "chat_admins_only"
    return ChatPolicy(
        restriction=restriction,
        permissions=frozenset(p.value for p in granted),
        title=group.name,
    )


@dataclass(frozen=True, slots=True)
class MemberAccess:
    """One member's standing in a group, for modules acting inside it (challenges)."""

    role: str
    permissions: frozenset[str]  # effective now (premium-gated tools drop after a lapse)
    role_permissions: frozenset[str]  # what the role grants with premium active
    premium_active: bool
    group_active: bool
    restricted: bool


async def share_active_group(session: AsyncSession, a: uuid.UUID, b: uuid.UUID) -> bool:
    """Both are current members (active or restricted) of the same active group: a shared
    context for connection requests (CONN-004). Removed and departed members don't count."""
    mine = (
        select(GroupMembership.group_id)
        .join(TravelGroup, TravelGroup.id == GroupMembership.group_id)
        .where(
            GroupMembership.user_id == a,
            GroupMembership.status.in_(_MEMBER),
            TravelGroup.status == GroupStatus.ACTIVE,
        )
    )
    shared = await session.scalar(
        select(GroupMembership.group_id)
        .where(
            GroupMembership.user_id == b,
            GroupMembership.status.in_(_MEMBER),
            GroupMembership.group_id.in_(mine),
        )
        .limit(1)
    )
    return shared is not None


async def member_access(
    session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID, *, now: datetime
) -> MemberAccess | None:
    """``None`` when the user is not a member (or the group does not exist)."""
    group = await session.get(TravelGroup, group_id)
    membership = await session.scalar(
        select(GroupMembership).where(
            GroupMembership.group_id == group_id, GroupMembership.user_id == user_id
        )
    )
    if group is None or membership is None or membership.status not in _MEMBER:
        return None
    settings = await session.get(GroupSettings, group_id)
    status = await billing.group_premium(session, group.owner_id, at=now)
    role = Role(membership.role)
    invite = bool(settings and settings.members_can_invite)
    return MemberAccess(
        role=role.value,
        permissions=frozenset(
            p.value
            for p in permissions(
                role, members_can_invite=invite, premium_active=status.premium_features_active
            )
        ),
        role_permissions=frozenset(
            p.value for p in permissions(role, members_can_invite=invite, premium_active=True)
        ),
        premium_active=status.premium_features_active,
        group_active=group.status == GroupStatus.ACTIVE,
        restricted=membership.status == MembershipStatus.RESTRICTED
        and (membership.restricted_until is None or membership.restricted_until > now),
    )


async def group_names(
    session: AsyncSession, group_ids: Sequence[uuid.UUID]
) -> dict[uuid.UUID, str]:
    """Names for coin history lines (wired into the wallet by main)."""
    if not group_ids:
        return {}
    rows = await session.execute(
        select(TravelGroup.id, TravelGroup.name).where(TravelGroup.id.in_(set(group_ids)))
    )
    return {row.id: row.name for row in rows}


async def group_name(session: AsyncSession, group_id: uuid.UUID) -> str | None:
    group = await session.get(TravelGroup, group_id)
    return group.name if group is not None else None


async def member_ids(session: AsyncSession, group_id: uuid.UUID) -> list[uuid.UUID]:
    """Every current member (notifications to the whole group)."""
    rows = await session.scalars(
        select(GroupMembership.user_id).where(
            GroupMembership.group_id == group_id, GroupMembership.status.in_(_MEMBER)
        )
    )
    return list(rows)


async def group_evidence(
    session: AsyncSession, group_id: uuid.UUID, reporter_id: uuid.UUID
) -> tuple[uuid.UUID | None, dict[str, Any]] | None:
    """Report evidence for a group (SAFE-002): only members can report it."""
    group = await session.get(TravelGroup, group_id)
    if group is None or not await is_group_member(session, group_id, reporter_id):
        return None
    return group.owner_id, {
        "name": group.name,
        "description": group.description,
        "status": group.status,
        "owner_id": str(group.owner_id) if group.owner_id else None,
    }


async def is_group_member(session: AsyncSession, group_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    status = await session.scalar(
        select(GroupMembership.status).where(
            and_(GroupMembership.group_id == group_id, GroupMembership.user_id == user_id)
        )
    )
    return status in _MEMBER


async def owned_active_groups(session: AsyncSession, owner_id: uuid.UUID) -> int:
    """Active groups the user owns: the ``groups.owned`` quota (GRP-002)."""
    count = await session.scalar(
        select(func.count())
        .select_from(TravelGroup)
        .where(TravelGroup.owner_id == owner_id, TravelGroup.status == GroupStatus.ACTIVE)
    )
    return int(count or 0)


async def quota_usage(
    session: AsyncSession, user_id: uuid.UUID, at: datetime
) -> dict[billing.Quota, int]:
    """Usage shown with the entitlements (injected by the composition root)."""
    return {billing.Quota.GROUPS_OWNED: await owned_active_groups(session, user_id)}


async def hand_over_owned_groups(session: AsyncSession, owner_id: uuid.UUID) -> None:
    """Before an owner's account is erased (docs/07 §5): each group passes to its longest-tenured
    admin, then moderator, then member; a group nobody is left in is archived, never deleted."""
    groups = (
        await session.scalars(
            select(TravelGroup).where(TravelGroup.owner_id == owner_id).with_for_update()
        )
    ).all()
    for group in groups:
        candidates = (
            await session.scalars(
                select(GroupMembership).where(
                    GroupMembership.group_id == group.id,
                    GroupMembership.user_id != owner_id,
                    GroupMembership.status.in_(_MEMBER),
                )
            )
        ).all()
        heir = min(
            candidates,
            key=lambda m: (-RANK[Role(m.role)], m.joined_at),
            default=None,
        )
        old = await session.scalar(
            select(GroupMembership).where(
                GroupMembership.group_id == group.id, GroupMembership.user_id == owner_id
            )
        )
        if old is not None:
            old.role = Role.ADMIN  # the row goes with the account; frees the one-owner index
            await session.flush()
        if heir is None:
            group.status = GroupStatus.ARCHIVED
            group.archived_at = func.now()
        else:
            heir.role = Role.OWNER
            group.owner_id = heir.user_id
            platform.record_event(
                session,
                aggregate_type="group",
                aggregate_id=group.id,
                event_type="group.ownership_transferred",
                payload={
                    "group_id": str(group.id),
                    "from_user_id": str(owner_id),
                    "to_user_id": str(heir.user_id),
                    "reason": "owner_account_deleted",
                },
            )
        group.version += 1
        await session.flush()


PREMIUM_WATCH_JOB = "groups.premium_watch"
GRACE_ENDING_NOTICE = timedelta(days=3)


def lapse_notice(
    state: str, grace_until: datetime | None, now: datetime, sent: str | None
) -> str | None:
    """Which notice is due (docs/07 §5): at the lapse (grace starts), 3 days before the grace
    ends, and when it ended. ``None`` when nothing new is due."""
    if state == "active":
        return None
    if state == "grace":
        if sent is None:
            return "grace"
        if sent == "grace" and grace_until is not None and grace_until - now <= GRACE_ENDING_NOTICE:
            return "grace_ending"
        return None
    return None if sent == "lapsed" else "lapsed"


async def watch_premium(session: AsyncSession, *, now: datetime) -> int:
    """Notify owners and admins as their group's premium status changes; members are never told
    about the owner's billing state. Returns how many notices were queued."""
    sent = 0
    groups = (
        await session.scalars(
            select(TravelGroup)
            .where(TravelGroup.status == GroupStatus.ACTIVE, TravelGroup.owner_id.is_not(None))
            .with_for_update(skip_locked=True)
        )
    ).all()
    for group in groups:
        status = await billing.group_premium(session, group.owner_id, at=now)
        if status.state.value == "active":
            group.premium_notice = None  # premium is back: start over next time
            continue
        notice = lapse_notice(status.state.value, status.grace_until, now, group.premium_notice)
        if notice is None:
            continue
        recipients = list(
            await session.scalars(
                select(GroupMembership.user_id).where(
                    GroupMembership.group_id == group.id,
                    GroupMembership.status.in_(_MEMBER),
                    GroupMembership.role.in_([Role.OWNER, Role.ADMIN]),
                )
            )
        )
        platform.record_event(
            session,
            aggregate_type="group",
            aggregate_id=group.id,
            event_type="group.premium_notice",
            payload={
                "group_id": str(group.id),
                "group_name": group.name,
                "variant": f"group_premium_{notice}",
                "grace_until": status.grace_until.isoformat() if status.grace_until else None,
                "recipient_ids": [str(u) for u in recipients],
            },
        )
        group.premium_notice = notice
        sent += 1
    return sent


def make_handlers(
    sessionmaker: async_sessionmaker[AsyncSession], clock: Clock
) -> dict[str, platform.JobHandler]:
    async def handle(job: platform.Job) -> None:
        async with sessionmaker() as session, session.begin():
            await watch_premium(session, now=clock.now())

    return {PREMIUM_WATCH_JOB: handle}


async def purge_expired(session: AsyncSession) -> int:
    """Mark expired invitations and pending transfers (rows are kept for the group's history)."""
    invitations = await session.execute(
        update(GroupInvitation)
        .where(
            GroupInvitation.status == InvitationStatus.ACTIVE,
            GroupInvitation.expires_at <= func.now(),
        )
        .values(status=InvitationStatus.EXPIRED)
    )
    transfers = await session.execute(
        update(GroupOwnershipTransfer)
        .where(
            GroupOwnershipTransfer.status == TransferStatus.PENDING,
            GroupOwnershipTransfer.expires_at <= func.now(),
        )
        .values(status=TransferStatus.EXPIRED)
    )
    return int(getattr(invitations, "rowcount", 0) or 0) + int(
        getattr(transfers, "rowcount", 0) or 0
    )


async def export_user_data(
    session: AsyncSession, user_id: uuid.UUID
) -> dict[str, list[dict[str, object]]]:
    """Personal-data export (BL-6.03; AUTH-011): what this module holds about the user."""
    from app.modules.groups.models import (
        GroupInvitation,
        GroupJoinRequest,
        GroupMembership,
        TravelGroup,
    )

    return {
        "group_memberships": await platform.export_rows(
            session, GroupMembership, GroupMembership.user_id == user_id
        ),
        "groups_owned": await platform.export_rows(
            session, TravelGroup, TravelGroup.owner_id == user_id, exclude=("premium_notice",)
        ),
        "group_invitations_received": await platform.export_rows(
            session, GroupInvitation, GroupInvitation.invitee_user_id == user_id
        ),
        "group_join_requests": await platform.export_rows(
            session, GroupJoinRequest, GroupJoinRequest.user_id == user_id, exclude=("reviewed_by",)
        ),
    }
