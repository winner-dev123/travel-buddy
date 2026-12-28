"""Notify people of pending direct group invitations made before invitations sent a notification
(2026-12-28). Each invitation gets at most one (the ``group_invitation:{id}`` dedupe key), so a
second run adds nothing; the push follows as for any notification.

``python -m app.modules.admin.notify_invitations [--apply]``

Without ``--apply`` it only counts what it would notify.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.groups.domain import InvitationKind, InvitationStatus
from app.modules.groups.models import GroupInvitation, TravelGroup
from app.modules.notifications import service as notifications
from app.modules.notifications.models import Notification


async def notify_pending(session: AsyncSession, *, apply: bool, now: datetime) -> str:
    """One line with the counts (never names or addresses)."""
    rows = (
        await session.execute(
            select(GroupInvitation, TravelGroup.name)
            .join(TravelGroup, TravelGroup.id == GroupInvitation.group_id)
            .where(
                GroupInvitation.kind == InvitationKind.DIRECT,
                GroupInvitation.status == InvitationStatus.ACTIVE,
                GroupInvitation.invitee_user_id.is_not(None),
                GroupInvitation.expires_at > now,
            )
            .order_by(GroupInvitation.created_at)
        )
    ).all()
    pending = []
    for invitation, group_name in rows:
        assert invitation.invitee_user_id is not None
        already = await session.scalar(
            select(Notification.id).where(
                Notification.user_id == invitation.invitee_user_id,
                Notification.dedupe_key == f"group_invitation:{invitation.id}",
            )
        )
        if already is None:
            pending.append((invitation, group_name))
    if not apply:
        return f"Would notify {len(pending)} of {len(rows)} pending direct invitations."
    sent = 0
    for invitation, group_name in pending:
        sent += await notifications.notify_from_event(
            session,
            "group.invited",
            str(invitation.id),
            {
                "group_id": str(invitation.group_id),
                "invitation_id": str(invitation.id),
                "inviter_id": str(invitation.created_by) if invitation.created_by else None,
                "invitee_id": str(invitation.invitee_user_id),
                "group_name": group_name,
            },
        )
    skipped = len(pending) - sent
    return f"Notified {sent} of {len(rows)} pending direct invitations" + (
        f" ({skipped} turned off by the person's settings or a block)." if skipped else "."
    )


async def _main(args: argparse.Namespace) -> int:
    import app.models_registry  # noqa: F401 - operator tool: every table for the foreign keys
    from app.core.config import get_settings
    from app.core.db import Database

    database = Database.from_settings(get_settings(), pool_size=1, max_overflow=0)
    try:
        async with database.sessionmaker() as session, session.begin():
            line = await notify_pending(session, apply=args.apply, now=datetime.now(UTC))
    finally:
        await database.dispose()
    sys.stdout.write(line + "\n")
    if not args.apply:
        sys.stdout.write("Dry run: nothing changed. Add --apply to notify.\n")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Notify pending direct group invitations made before they sent notifications"
    )
    parser.add_argument("--apply", action="store_true")
    return asyncio.run(_main(parser.parse_args(argv)))


if __name__ == "__main__":
    raise SystemExit(main())
