"""Coins (ADR-0042): balances, the history behind them, prize pools and prices.

Everything that moves coins runs inside the caller's transaction, so a group is never created
without its fee being paid, and a game is never published without its prize set aside. A wallet
row is locked for every change; transfers lock both wallets in id order.

Billing credits packs through :func:`credit_purchase` / :func:`reverse_purchase` (injected by
the composition root, since billing sits below this module).
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import asdict, fields
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError, ErrorCode, FieldError
from app.core.pagination import CursorCodec, PageInfo, clamp_limit
from app.core.time import Clock
from app.modules.platform import service as platform
from app.modules.profiles import service as profiles
from app.modules.wallet.domain import (
    DEFAULT_PRICES,
    CoinPrices,
    HoldStatus,
    price_problems,
)
from app.modules.wallet.domain import CapacityCost as CapacityCost
from app.modules.wallet.domain import CreationCost as CreationCost
from app.modules.wallet.domain import EntryKind as EntryKind
from app.modules.wallet.domain import capacity_cost as capacity_cost
from app.modules.wallet.domain import creation_cost as creation_cost
from app.modules.wallet.domain import split_prize as split_prize
from app.modules.wallet.models import CoinEntry, CoinHold, CoinPriceSettings, CoinWallet
from app.modules.wallet.schemas import (
    AdminCoinPricesOut,
    AdminWalletOut,
    CoinEntryOut,
    CoinEntryPage,
    CoinGroup,
    CoinParty,
    CoinPricesOut,
    UpdateCoinPricesRequest,
    WalletOut,
)

RECEIVED_EVENT = "wallet.coins_received"
_PRIZE_KINDS = frozenset({EntryKind.PRIZE_HOLD, EntryKind.PRIZE_PAYOUT, EntryKind.PRIZE_REFUND})
_PRICE_FIELDS = tuple(f.name for f in fields(CoinPrices))

GroupNames = Callable[[AsyncSession, Sequence[uuid.UUID]], Awaitable[Mapping[uuid.UUID, str]]]


# ─────────────────────────────── prices ───────────────────────────────


async def current_prices(session: AsyncSession) -> CoinPrices:
    row = await session.get(CoinPriceSettings, 1)
    if row is None:
        return DEFAULT_PRICES
    return CoinPrices(**{name: getattr(row, name) for name in _PRICE_FIELDS})


def prices_out(prices: CoinPrices) -> CoinPricesOut:
    return CoinPricesOut(**asdict(prices))


def require_quote(expected: int | None, actual: int) -> None:
    """The client shows a price and sends it back: charge only what the person agreed to.
    ``409 coin_price_changed`` (with the current price) when it changed or was never shown."""
    if actual <= 0 and not expected:
        return
    if expected != actual:
        raise AppError(
            ErrorCode.COIN_PRICE_CHANGED,
            f"This costs {actual} coins now.",
            extensions={"coins": actual},
        )


# ─────────────────────────────── balances ───────────────────────────────


def _insufficient(balance: int, needed: int) -> AppError:
    return AppError(
        ErrorCode.INSUFFICIENT_COINS,
        f"You need {needed} coins; you have {max(balance, 0)}.",
        extensions={"balance": balance, "required": needed},
    )


async def _wallet(session: AsyncSession, user_id: uuid.UUID) -> CoinWallet:
    """The user's wallet row, created on first use and locked for this transaction."""
    await session.execute(insert(CoinWallet).values(user_id=user_id).on_conflict_do_nothing())
    wallet = await session.get(CoinWallet, user_id, with_for_update=True, populate_existing=True)
    assert wallet is not None
    return wallet


async def balance_of(session: AsyncSession, user_id: uuid.UUID) -> int:
    value = await session.scalar(select(CoinWallet.balance).where(CoinWallet.user_id == user_id))
    return int(value or 0)


async def _post(
    session: AsyncSession,
    wallet: CoinWallet,
    kind: EntryKind,
    coins: int,
    *,
    now: datetime,
    reference: str | None = None,
    group_id: uuid.UUID | None = None,
    counterparty_id: uuid.UUID | None = None,
    note: str | None = None,
) -> CoinEntry | None:
    """Apply one signed change and write it down; ``None`` (nothing changed) when an entry with
    this reference was already posted."""
    if reference is not None:
        seen = await session.scalar(
            select(CoinEntry.id).where(
                CoinEntry.user_id == wallet.user_id,
                CoinEntry.kind == kind,
                CoinEntry.reference == reference,
            )
        )
        if seen is not None:
            return None
    wallet.balance += coins
    wallet.updated_at = now
    entry = CoinEntry(
        user_id=wallet.user_id,
        kind=kind,
        coins=coins,
        balance_after=wallet.balance,
        reference=reference,
        group_id=group_id,
        counterparty_id=counterparty_id,
        note=note,
        created_at=now,
    )
    session.add(entry)
    await session.flush()
    return entry


async def credit(
    session: AsyncSession,
    user_id: uuid.UUID,
    coins: int,
    kind: EntryKind,
    *,
    now: datetime,
    reference: str | None = None,
    group_id: uuid.UUID | None = None,
    counterparty_id: uuid.UUID | None = None,
    note: str | None = None,
) -> bool:
    """Add coins; ``False`` when this reference was credited before."""
    if coins <= 0:
        raise ValueError("credit needs a positive amount")
    wallet = await _wallet(session, user_id)
    entry = await _post(
        session,
        wallet,
        kind,
        coins,
        now=now,
        reference=reference,
        group_id=group_id,
        counterparty_id=counterparty_id,
        note=note,
    )
    return entry is not None


async def spend(
    session: AsyncSession,
    user_id: uuid.UUID,
    coins: int,
    kind: EntryKind,
    *,
    now: datetime,
    reference: str | None = None,
    group_id: uuid.UUID | None = None,
    counterparty_id: uuid.UUID | None = None,
    note: str | None = None,
) -> int:
    """Take coins for something the user is buying; ``402 insufficient_coins`` when the balance
    doesn't cover it. Returns the new balance."""
    if coins <= 0:
        raise ValueError("spend needs a positive amount")
    wallet = await _wallet(session, user_id)
    if wallet.balance < coins:
        raise _insufficient(wallet.balance, coins)
    await _post(
        session,
        wallet,
        kind,
        -coins,
        now=now,
        reference=reference,
        group_id=group_id,
        counterparty_id=counterparty_id,
        note=note,
    )
    return wallet.balance


async def transfer(
    session: AsyncSession,
    *,
    sender_id: uuid.UUID,
    recipient_id: uuid.UUID,
    coins: int,
    group_id: uuid.UUID,
    note: str | None,
    now: datetime,
    group_name: str | None = None,
) -> tuple[uuid.UUID, int]:
    """A reward from one member to another (the caller checked both belong to the group).
    Returns (transfer id, the sender's balance after)."""
    prices = await current_prices(session)
    if coins < 1 or coins > prices.reward_max:
        message = f"Send between 1 and {prices.reward_max} coins."
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            message,
            errors=[FieldError(field="/coins", code="out_of_range", message=message)],
        )
    if sender_id == recipient_id:
        raise AppError(ErrorCode.BAD_REQUEST, "You can't reward yourself.")
    first, second = sorted((sender_id, recipient_id))
    wallets = {first: await _wallet(session, first), second: await _wallet(session, second)}
    sent_today = await session.scalar(
        select(func.coalesce(func.sum(-CoinEntry.coins), 0)).where(
            CoinEntry.user_id == sender_id,
            CoinEntry.kind == EntryKind.REWARD_SENT,
            CoinEntry.created_at > now - timedelta(hours=24),
        )
    )
    if int(sent_today or 0) + coins > prices.reward_daily_max:
        raise AppError(
            ErrorCode.RATE_LIMITED,
            f"You can send up to {prices.reward_daily_max} coins a day.",
            extensions={"limit": prices.reward_daily_max, "sent": int(sent_today or 0)},
        )
    sender = wallets[sender_id]
    if sender.balance < coins:
        raise _insufficient(sender.balance, coins)
    transfer_id = uuid.uuid4()
    text = note.strip() if note and note.strip() else None
    common: dict[str, Any] = {"now": now, "reference": str(transfer_id), "group_id": group_id}
    await _post(
        session,
        sender,
        EntryKind.REWARD_SENT,
        -coins,
        counterparty_id=recipient_id,
        note=text,
        **common,
    )
    await _post(
        session,
        wallets[recipient_id],
        EntryKind.REWARD_RECEIVED,
        coins,
        counterparty_id=sender_id,
        note=text,
        **common,
    )
    platform.record_event(
        session,
        aggregate_type="user",
        aggregate_id=recipient_id,
        event_type=RECEIVED_EVENT,
        payload={
            "user_id": str(recipient_id),
            "sender_id": str(sender_id),
            "group_id": str(group_id),
            "group_name": group_name,
            "coins": coins,
            "transfer_id": str(transfer_id),
        },
    )
    return transfer_id, sender.balance


# ─────────────────────────────── purchases (billing hook) ───────────────────────────────


async def credit_purchase(
    session: AsyncSession, user_id: uuid.UUID, purchase_id: uuid.UUID, coins: int, now: datetime
) -> bool:
    """A verified coin pack: once per purchase, however often the store or webhook repeats."""
    return await credit(
        session, user_id, coins, EntryKind.PURCHASE, now=now, reference=str(purchase_id)
    )


async def reverse_purchase(
    session: AsyncSession, user_id: uuid.UUID, purchase_id: uuid.UUID, coins: int, now: datetime
) -> bool:
    """A refunded or charged-back pack takes its coins back, even below zero when they were
    already spent (spending then waits until the balance is positive again). Once only."""
    reference = str(purchase_id)
    credited = await session.scalar(
        select(CoinEntry.id).where(
            CoinEntry.user_id == user_id,
            CoinEntry.kind == EntryKind.PURCHASE,
            CoinEntry.reference == reference,
        )
    )
    if credited is None:
        return False
    wallet = await _wallet(session, user_id)
    entry = await _post(
        session, wallet, EntryKind.PURCHASE_REVERSAL, -coins, now=now, reference=reference
    )
    return entry is not None


# ─────────────────────────────── prize pools ───────────────────────────────


def check_prize(prices: CoinPrices, coins: int | None) -> None:
    if coins is None:
        return
    if not prices.prize_min <= coins <= prices.prize_max:
        message = f"A coin prize is between {prices.prize_min} and {prices.prize_max} coins."
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            message,
            errors=[FieldError(field="/coin_prize", code="out_of_range", message=message)],
        )


async def hold_prize(
    session: AsyncSession,
    *,
    challenge_id: uuid.UUID,
    group_id: uuid.UUID,
    funder_id: uuid.UUID,
    coins: int,
    now: datetime,
) -> None:
    """Set a game's prize aside when it is published (``402`` when the funder can't cover it)."""
    await spend(
        session,
        funder_id,
        coins,
        EntryKind.PRIZE_HOLD,
        now=now,
        reference=str(challenge_id),
        group_id=group_id,
    )
    session.add(
        CoinHold(
            challenge_id=challenge_id,
            group_id=group_id,
            funder_id=funder_id,
            coins=coins,
            created_at=now,
        )
    )
    await session.flush()


async def _open_hold(session: AsyncSession, challenge_id: uuid.UUID) -> CoinHold | None:
    hold: CoinHold | None = await session.scalar(
        select(CoinHold)
        .where(CoinHold.challenge_id == challenge_id, CoinHold.status == HoldStatus.HELD)
        .with_for_update()
    )
    return hold


async def held_prize(session: AsyncSession, challenge_id: uuid.UUID) -> int | None:
    """The coins set aside for a game (held or already settled), if it has a coin prize."""
    value = await session.scalar(
        select(CoinHold.coins).where(CoinHold.challenge_id == challenge_id)
    )
    return int(value) if value is not None else None


def _hold_reference(hold: CoinHold) -> str:
    """Prize entries point at their game (the hold itself once the game is gone)."""
    return str(hold.challenge_id or hold.id)


async def _refund(session: AsyncSession, hold: CoinHold, coins: int, now: datetime) -> None:
    if coins > 0 and hold.funder_id is not None:
        await credit(
            session,
            hold.funder_id,
            coins,
            EntryKind.PRIZE_REFUND,
            now=now,
            reference=_hold_reference(hold),
            group_id=hold.group_id,
        )


async def pay_prize(
    session: AsyncSession,
    *,
    challenge_id: uuid.UUID,
    shares: Mapping[uuid.UUID, int],
    now: datetime,
    title: str | None = None,
) -> int:
    """Pay the winners their shares; what is left goes back to the funder. Returns the coins
    paid out (0 when the game had no coin prize). Each winner is told what they won."""
    hold = await _open_hold(session, challenge_id)
    if hold is None:
        return 0
    paid = 0
    for person, coins in sorted(shares.items()):
        if coins <= 0 or paid + coins > hold.coins:
            continue
        await credit(
            session,
            person,
            coins,
            EntryKind.PRIZE_PAYOUT,
            now=now,
            reference=_hold_reference(hold),
            group_id=hold.group_id,
            counterparty_id=hold.funder_id,
        )
        paid += coins
        platform.record_event(
            session,
            aggregate_type="user",
            aggregate_id=person,
            event_type=RECEIVED_EVENT,
            payload={
                "user_id": str(person),
                "sender_id": str(hold.funder_id),
                "group_id": str(hold.group_id) if hold.group_id else None,
                "coins": coins,
                "transfer_id": f"prize:{challenge_id}:{person}",
                "prize_title": title or "",
            },
        )
    await _refund(session, hold, hold.coins - paid, now)
    hold.status = HoldStatus.PAID if paid else HoldStatus.REFUNDED
    hold.settled_at = now
    await session.flush()
    return paid


async def refund_prize(session: AsyncSession, *, challenge_id: uuid.UUID, now: datetime) -> bool:
    """A cancelled game gives its prize back to whoever funded it."""
    hold = await _open_hold(session, challenge_id)
    if hold is None:
        return False
    await _refund(session, hold, hold.coins, now)
    hold.status = HoldStatus.REFUNDED
    hold.settled_at = now
    await session.flush()
    return True


async def refund_orphaned_holds(session: AsyncSession, *, now: datetime) -> int:
    """Prizes whose game is gone (its group was deleted) go back to their funders."""
    rows = list(
        await session.scalars(
            select(CoinHold)
            .where(CoinHold.status == HoldStatus.HELD, CoinHold.challenge_id.is_(None))
            .with_for_update(skip_locked=True)
            .limit(200)
        )
    )
    for hold in rows:
        await _refund(session, hold, hold.coins, now)
        hold.status = HoldStatus.REFUNDED
        hold.settled_at = now
    await session.flush()
    return len(rows)


# ─────────────────────────────── history ───────────────────────────────


async def _entries_out(
    session: AsyncSession, rows: Sequence[CoinEntry], group_names: GroupNames | None
) -> list[CoinEntryOut]:
    people = await profiles.authors(
        session, [r.counterparty_id for r in rows if r.counterparty_id is not None]
    )
    group_ids = [r.group_id for r in rows if r.group_id is not None]
    names = await group_names(session, group_ids) if group_names and group_ids else {}
    out = []
    for row in rows:
        person = people.get(row.counterparty_id) if row.counterparty_id else None
        name = names.get(row.group_id) if row.group_id else None
        challenge = None
        if row.kind in _PRIZE_KINDS and row.reference:
            challenge = uuid.UUID(row.reference)
        out.append(
            CoinEntryOut(
                id=row.id,
                kind=row.kind,  # type: ignore[arg-type]
                coins=row.coins,
                balance_after=row.balance_after,
                group=CoinGroup(id=row.group_id, name=name)
                if row.group_id is not None and name is not None
                else None,
                counterparty=CoinParty(
                    id=person.id, handle=person.handle, display_name=person.display_name
                )
                if person is not None
                else None,
                challenge_id=challenge,
                note=row.note,
                created_at=row.created_at,
            )
        )
    return out


class WalletService:
    def __init__(
        self,
        *,
        sessionmaker: async_sessionmaker[AsyncSession],
        clock: Clock,
        cursors: CursorCodec,
        group_names: GroupNames | None = None,
    ) -> None:
        self._sessionmaker = sessionmaker
        self._clock = clock
        self._cursors = cursors
        self._group_names = group_names

    async def wallet(self, user_id: uuid.UUID) -> WalletOut:
        async with self._sessionmaker() as session:
            return WalletOut(
                balance=await balance_of(session, user_id),
                prices=prices_out(await current_prices(session)),
            )

    async def entries(
        self, user_id: uuid.UUID, *, cursor: str | None, limit: int | None
    ) -> CoinEntryPage:
        """My coin history, newest first."""
        size = clamp_limit(limit)
        scope = f"wallet.entries:{user_id}"
        conditions: list[Any] = [CoinEntry.user_id == user_id]
        if cursor:
            position = self._cursors.decode(cursor, scope=scope)
            at = datetime.fromisoformat(str(position["at"]))
            last = uuid.UUID(str(position["id"]))
            conditions.append(
                or_(
                    CoinEntry.created_at < at,
                    and_(CoinEntry.created_at == at, CoinEntry.id < last),
                )
            )
        async with self._sessionmaker() as session:
            rows = list(
                await session.scalars(
                    select(CoinEntry)
                    .where(*conditions)
                    .order_by(CoinEntry.created_at.desc(), CoinEntry.id.desc())
                    .limit(size + 1)
                )
            )
            has_more = len(rows) > size
            rows = rows[:size]
            data = await _entries_out(session, rows, self._group_names)
        next_cursor = (
            self._cursors.encode(
                {"at": rows[-1].created_at.isoformat(), "id": str(rows[-1].id)}, scope=scope
            )
            if has_more and rows
            else None
        )
        return CoinEntryPage(data=data, page=PageInfo(next_cursor=next_cursor, has_more=has_more))


# ─────────────────────────────── staff ───────────────────────────────


async def admin_prices(session: AsyncSession) -> AdminCoinPricesOut:
    row = await session.get(CoinPriceSettings, 1)
    prices = await current_prices(session)
    return AdminCoinPricesOut(
        **asdict(prices),
        defaults=prices_out(DEFAULT_PRICES),
        version=row.version if row is not None else 0,
        updated_at=row.updated_at if row is not None else None,
        updated_by=row.updated_by if row is not None else None,
    )


async def update_prices(
    session: AsyncSession, request: UpdateCoinPricesRequest, *, staff_id: uuid.UUID, now: datetime
) -> tuple[AdminCoinPricesOut, AdminCoinPricesOut]:
    """Replace the prices (optimistic: ``version`` must match). Returns (before, after)."""
    values = request.model_dump(exclude={"version"})
    problems = price_problems(values)
    if problems:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            problems[0][1],
            errors=[FieldError(field=f"/{f}", code="invalid", message=m) for f, m in problems],
        )
    row = await session.get(CoinPriceSettings, 1, with_for_update=True)
    before = await admin_prices(session)
    if request.version != before.version:
        raise AppError(
            ErrorCode.CONFLICT, "The prices changed since you loaded them. Reload and try again."
        )
    if row is None:
        row = CoinPriceSettings(id=1, version=0, **values)
        session.add(row)
    else:
        for name, value in values.items():
            setattr(row, name, value)
    row.version = before.version + 1
    row.updated_at = now
    row.updated_by = staff_id
    try:
        await session.flush()
    except IntegrityError as exc:  # another first save won the singleton row
        raise AppError(
            ErrorCode.CONFLICT, "The prices changed since you loaded them. Reload and try again."
        ) from exc
    return before, await admin_prices(session)


async def staff_wallet(
    session: AsyncSession, user_id: uuid.UUID, *, group_names: GroupNames | None = None
) -> AdminWalletOut:
    rows = list(
        await session.scalars(
            select(CoinEntry)
            .where(CoinEntry.user_id == user_id)
            .order_by(CoinEntry.created_at.desc(), CoinEntry.id.desc())
            .limit(50)
        )
    )
    return AdminWalletOut(
        user_id=user_id,
        balance=await balance_of(session, user_id),
        entries=await _entries_out(session, rows, group_names),
    )


async def staff_adjust(
    session: AsyncSession, user_id: uuid.UUID, coins: int, note: str, *, now: datetime
) -> int:
    """Support credits and corrections (audited by the caller). A correction may not take a
    balance below zero. Returns the new balance."""
    if coins == 0:
        raise AppError(ErrorCode.BAD_REQUEST, "Adjust by at least one coin.")
    wallet = await _wallet(session, user_id)
    if coins < 0 and wallet.balance + coins < 0:
        raise _insufficient(wallet.balance, -coins)
    await _post(session, wallet, EntryKind.STAFF_ADJUSTMENT, coins, now=now, note=note.strip())
    return wallet.balance


# ─────────────────────────────── privacy ───────────────────────────────


async def export_user_data(
    session: AsyncSession, user_id: uuid.UUID
) -> dict[str, list[dict[str, object]]]:
    """Personal-data export (AUTH-011): the balance, its history and funded prizes."""
    return {
        "coin_wallet": await platform.export_rows(
            session, CoinWallet, CoinWallet.user_id == user_id
        ),
        "coin_history": await platform.export_rows(
            session, CoinEntry, CoinEntry.user_id == user_id
        ),
        "coin_prizes_funded": await platform.export_rows(
            session, CoinHold, CoinHold.funder_id == user_id
        ),
    }
