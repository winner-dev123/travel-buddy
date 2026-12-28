"""Credit or correct an account's coins from the command line (ADR-0042), e.g. the owner's own
test account.

``python -m app.modules.admin.adjust_coins --email EMAIL --coins N --note TEXT [--apply]``

The same staff adjustment the console makes (``/v1/admin/users/{id}/wallet/adjustments``): the
note is shown in the traveller's coin history, a correction (negative ``--coins``) can't take the
balance below zero, and it is audited as a ``system`` action. Without ``--apply`` it only reports
what it would do.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.identity import service as identity
from app.modules.observability import service as observability
from app.modules.wallet import service as wallet

#: Same bound as the console's ``StaffAdjustmentRequest``.
MAX_COINS = 1_000_000


async def adjust(
    session: AsyncSession, *, email: str, coins: int, note: str, apply: bool, now: datetime
) -> str:
    """One line describing the outcome (never the email address itself)."""
    if coins == 0 or abs(coins) > MAX_COINS:
        return f"Adjust by 1 to {MAX_COINS:,} coins (or minus that); nothing changed."
    if len(note.strip()) < 3:
        return "Give a note of at least 3 characters (the traveller sees it); nothing changed."
    user_id = await identity.user_id_by_email(session, email)
    if user_id is None:
        return "No account uses that email address. Register it in the app or on the website first."
    if not await identity.is_active(session, user_id):
        return f"Account {user_id} is not active; nothing changed."
    before = await wallet.balance_of(session, user_id)
    if not apply:
        return f"Would change account {user_id} from {before:,} to {before + coins:,} coins."
    balance = await wallet.staff_adjust(session, user_id, coins, note, now=now)
    observability.audit(
        session,
        actor_id=None,
        actor_type="system",
        action="wallet.adjusted",
        resource_type="user",
        resource_id=user_id,
        metadata={
            "coins": coins,
            "note": note.strip(),
            "balance": balance,
            "via": "adjust_coins command",
        },
    )
    return f"Account {user_id} now has {balance:,} coins (was {before:,})."


async def _main(args: argparse.Namespace) -> int:
    import app.models_registry  # noqa: F401 - operator tool: every table for the foreign keys
    from app.core.config import get_settings
    from app.core.db import Database

    database = Database.from_settings(get_settings(), pool_size=1, max_overflow=0)
    try:
        async with database.sessionmaker() as session, session.begin():
            line = await adjust(
                session,
                email=args.email,
                coins=args.coins,
                note=args.note,
                apply=args.apply,
                now=datetime.now(UTC),
            )
    finally:
        await database.dispose()
    sys.stdout.write(line + "\n")
    if not args.apply:
        sys.stdout.write("Dry run: nothing changed. Add --apply to change the balance.\n")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Credit or correct a Travel Buddy account's coins")
    parser.add_argument("--email", required=True)
    parser.add_argument("--coins", type=int, required=True)
    parser.add_argument("--note", required=True)
    parser.add_argument("--apply", action="store_true")
    return asyncio.run(_main(parser.parse_args(argv)))


if __name__ == "__main__":
    raise SystemExit(main())
