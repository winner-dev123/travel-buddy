"""Coin tables (ADR-0042). Private to the wallet module.

``coin_wallets`` holds the balance (locked per change); ``coin_ledger`` is the append-only
history that explains it; ``coin_holds`` are prize pools set aside when a game is published.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    Text,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base, enum_check
from app.core.ids import uuid7
from app.modules.wallet.domain import EntryKind, HoldStatus


class CoinWallet(Base):
    __tablename__ = "coin_wallets"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # May dip below zero only when a refunded pack's coins were already spent (then nothing
    # can be spent until it is back above zero).
    balance: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CoinEntry(Base):
    __tablename__ = "coin_ledger"
    __table_args__ = (
        enum_check("kind", EntryKind, "kind_enum"),
        CheckConstraint("coins <> 0", name="nonzero"),
        Index("ix_coin_ledger__user_created", "user_id", "created_at"),
        # One credit per purchase, payout or reward: a retried webhook never pays twice.
        Index(
            "uq_coin_ledger__reference",
            "user_id",
            "kind",
            "reference",
            unique=True,
            postgresql_where=text("reference IS NOT NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid7)
    # SET NULL: the history outlives the account, pseudonymized (like billing records).
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    kind: Mapped[str] = mapped_column(Text)
    coins: Mapped[int] = mapped_column(BigInteger)  # signed: + received, - spent
    balance_after: Mapped[int] = mapped_column(BigInteger)
    reference: Mapped[str | None] = mapped_column(Text)  # purchase, challenge, transfer…
    group_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("travel_groups.id", ondelete="SET NULL")
    )
    counterparty_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CoinHold(Base):
    """A game's coin prize, taken from the funder at publish and paid out with the results (or
    refunded when the game is cancelled or its group deleted)."""

    __tablename__ = "coin_holds"
    __table_args__ = (
        enum_check("status", HoldStatus, "status_enum"),
        CheckConstraint("coins > 0", name="positive"),
        Index("ix_coin_holds__held", "status", postgresql_where=text("status = 'held'")),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid7)
    challenge_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("group_challenges.id", ondelete="SET NULL"), unique=True
    )
    group_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("travel_groups.id", ondelete="SET NULL")
    )
    funder_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    coins: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(Text, server_default=text("'held'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    settled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class CoinPriceSettings(Base):
    """Staff overrides of :class:`~app.modules.wallet.domain.CoinPrices` (at most one row; no
    row means the defaults)."""

    __tablename__ = "coin_prices"
    __table_args__ = (CheckConstraint("id = 1", name="singleton"),)

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, default=1)
    group_create: Mapped[int] = mapped_column(Integer)
    extra_group: Mapped[int] = mapped_column(Integer)
    max_owned_groups: Mapped[int] = mapped_column(Integer)
    capacity_step: Mapped[int] = mapped_column(Integer)
    capacity_step_coins: Mapped[int] = mapped_column(Integer)
    max_capacity: Mapped[int] = mapped_column(Integer)
    reward_max: Mapped[int] = mapped_column(Integer)
    reward_daily_max: Mapped[int] = mapped_column(Integer)
    prize_min: Mapped[int] = mapped_column(Integer)
    prize_max: Mapped[int] = mapped_column(Integer)
    version: Mapped[int] = mapped_column(Integer, server_default=text("1"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # staff; no FK, like audit actors
