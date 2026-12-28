"""Give an account Premium from the command line (BILL-009), e.g. test accounts on a staging
server without billing, where groups and voice rooms are otherwise out of reach.

``python -m app.modules.admin.grant_premium --email EMAIL (--days DAYS | --permanent) --reason TEXT
[--apply]``

``--days`` makes the same grant the staff console makes (an ``admin_grant`` entitlement ending
within a year). ``--permanent`` makes one with no end date, for the owner's own test account; the
staff console can't, and running it again reuses the grant already there. Either is audited as a
``system`` action with the reason. Without ``--apply`` it only reports what it would do. Revoke it
from the staff API (``/v1/admin/entitlement-grants/{id}/revoke``).
"""

from __future__ import annotations

import argparse
import asyncio
import sys
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.billing import service as billing
from app.modules.identity import service as identity
from app.modules.observability import service as observability


async def grant(
    session: AsyncSession,
    *,
    email: str,
    days: int | None,
    reason: str,
    apply: bool,
    now: datetime,
) -> str:
    """One line describing the outcome (never the email address itself). ``days=None`` gives
    Premium with no end date."""
    user_id = await identity.user_id_by_email(session, email)
    if user_id is None:
        return "No account uses that email address. Register it in the app or on the website first."
    if not await identity.is_active(session, user_id):
        return f"Account {user_id} is not active; nothing granted."
    if days is None:
        return await _grant_lasting(session, user_id, reason=reason, apply=apply, now=now)
    ends_at = now + timedelta(days=days)
    if not apply:
        return f"Would give account {user_id} Premium until {ends_at:%Y-%m-%d}."
    out = await billing.grant_entitlement(session, user_id, key="premium", ends_at=ends_at, now=now)
    observability.audit(
        session,
        actor_id=None,
        actor_type="system",
        action="entitlement.granted",
        resource_type="user",
        resource_id=user_id,
        metadata={
            "grant_id": str(out.id),
            "entitlement_key": "premium",
            "ends_at": ends_at.isoformat(),
            "reason": reason,
            "via": "grant_premium command",
        },
    )
    return f"Gave account {user_id} Premium until {ends_at:%Y-%m-%d} (grant {out.id})."


async def _grant_lasting(
    session: AsyncSession, user_id: uuid.UUID, *, reason: str, apply: bool, now: datetime
) -> str:
    if not apply:
        return f"Would give account {user_id} Premium with no end date."
    out, created = await billing.grant_lasting_entitlement(session, user_id, key="premium", now=now)
    if not created:
        return f"Account {user_id} already has Premium with no end date (grant {out.id})."
    observability.audit(
        session,
        actor_id=None,
        actor_type="system",
        action="entitlement.granted",
        resource_type="user",
        resource_id=user_id,
        metadata={
            "grant_id": str(out.id),
            "entitlement_key": "premium",
            "ends_at": None,
            "reason": reason,
            "via": "grant_premium command",
        },
    )
    return f"Gave account {user_id} Premium with no end date (grant {out.id})."


async def _main(args: argparse.Namespace) -> int:
    from app.core.config import get_settings
    from app.core.db import Database

    database = Database.from_settings(get_settings(), pool_size=1, max_overflow=0)
    try:
        async with database.sessionmaker() as session, session.begin():
            line = await grant(
                session,
                email=args.email,
                days=args.days,
                reason=args.reason,
                apply=args.apply,
                now=datetime.now(UTC),
            )
    finally:
        await database.dispose()
    sys.stdout.write(line + "\n")
    if not args.apply:
        sys.stdout.write("Dry run: nothing changed. Add --apply to grant.\n")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Give a Travel Buddy account Premium")
    parser.add_argument("--email", required=True)
    length = parser.add_mutually_exclusive_group(required=True)
    length.add_argument("--days", type=int, choices=range(1, 366), metavar="1-365")
    length.add_argument("--permanent", action="store_true", help="Premium with no end date")
    parser.add_argument("--reason", required=True)
    parser.add_argument("--apply", action="store_true")
    return asyncio.run(_main(parser.parse_args(argv)))


if __name__ == "__main__":
    raise SystemExit(main())
