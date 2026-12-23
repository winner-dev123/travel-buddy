"""Coin API models (ADR-0042)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.pagination import PageInfo
from app.modules.wallet.domain import NOTE_MAX

EntryKindKey = Literal[
    "purchase",
    "purchase_reversal",
    "reward_sent",
    "reward_received",
    "prize_hold",
    "prize_payout",
    "prize_refund",
    "group_create",
    "group_capacity",
    "staff_adjustment",
]


class CoinPricesOut(BaseModel):
    """What things cost in coins right now."""

    group_create: int
    extra_group: int
    max_owned_groups: int
    capacity_step: int
    capacity_step_coins: int
    max_capacity: int
    reward_max: int
    reward_daily_max: int
    prize_min: int
    prize_max: int


class WalletOut(BaseModel):
    balance: int
    prices: CoinPricesOut


class CoinParty(BaseModel):
    id: uuid.UUID
    handle: str
    display_name: str


class CoinGroup(BaseModel):
    id: uuid.UUID
    name: str


class CoinEntryOut(BaseModel):
    id: uuid.UUID
    kind: EntryKindKey
    coins: int  # + received, - spent
    balance_after: int
    group: CoinGroup | None = None
    counterparty: CoinParty | None = None
    challenge_id: uuid.UUID | None = None  # prize entries
    note: str | None = None
    created_at: datetime


class CoinEntryPage(BaseModel):
    data: list[CoinEntryOut]
    page: PageInfo


class AdminCoinPricesOut(CoinPricesOut):
    defaults: CoinPricesOut
    version: int  # 0 while the defaults apply
    updated_at: datetime | None = None
    updated_by: uuid.UUID | None = None


class UpdateCoinPricesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    group_create: int = Field(ge=0, le=1_000_000)
    extra_group: int = Field(ge=0, le=1_000_000)
    max_owned_groups: int = Field(ge=1, le=1_000)
    capacity_step: int = Field(ge=1, le=500)
    capacity_step_coins: int = Field(ge=0, le=1_000_000)
    max_capacity: int = Field(ge=50, le=500)
    reward_max: int = Field(ge=1, le=10_000_000)
    reward_daily_max: int = Field(ge=1, le=100_000_000)
    prize_min: int = Field(ge=1, le=10_000_000)
    prize_max: int = Field(ge=1, le=100_000_000)
    version: int = Field(ge=0)


class StaffAdjustmentRequest(BaseModel):
    """Support credits or corrections; always with a reason the traveller can read."""

    model_config = ConfigDict(extra="forbid")

    coins: int = Field(ge=-1_000_000, le=1_000_000)
    note: str = Field(min_length=3, max_length=NOTE_MAX)


class AdminWalletOut(BaseModel):
    user_id: uuid.UUID
    balance: int
    entries: list[CoinEntryOut]
