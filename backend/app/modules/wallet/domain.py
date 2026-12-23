"""Coin rules (pure; ADR-0042).

Coins are bought in packs through store billing (Apple, Google) or Stripe on the web, and are
spent only inside the app: rewards to group members, game prize pools held until the results,
and group costs. They never turn back into money, so nothing here is a payout or a balance of
value owed to anyone.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from enum import StrEnum
from typing import Final
from uuid import UUID


class EntryKind(StrEnum):
    PURCHASE = "purchase"
    PURCHASE_REVERSAL = "purchase_reversal"  # a refunded or charged-back pack
    REWARD_SENT = "reward_sent"
    REWARD_RECEIVED = "reward_received"
    PRIZE_HOLD = "prize_hold"
    PRIZE_PAYOUT = "prize_payout"
    PRIZE_REFUND = "prize_refund"
    GROUP_CREATE = "group_create"
    GROUP_CAPACITY = "group_capacity"
    STAFF_ADJUSTMENT = "staff_adjustment"


class HoldStatus(StrEnum):
    HELD = "held"
    PAID = "paid"
    REFUNDED = "refunded"


BASE_CAPACITY: Final = 50  # what every group may hold without paying (GRP-012)
CAPACITY_CEILING: Final = 500  # the most staff may allow for any group
NOTE_MAX: Final = 140


@dataclass(frozen=True, slots=True)
class CoinPrices:
    """What things cost in coins; staff change them in the console (defaults: ADR-0042)."""

    group_create: int = 100
    extra_group: int = 500  # on top of group_create, for each group past the plan's quota
    max_owned_groups: int = 30  # paid groups included
    capacity_step: int = 50  # seats added per step above BASE_CAPACITY
    capacity_step_coins: int = 250
    max_capacity: int = 200
    reward_max: int = 10_000  # one reward
    reward_daily_max: int = 50_000  # sent per person in 24 h
    prize_min: int = 10
    prize_max: int = 100_000


DEFAULT_PRICES: Final = CoinPrices()


@dataclass(frozen=True, slots=True)
class CreationCost:
    coins: int
    extra_group: bool  # past the plan's included groups


def creation_cost(prices: CoinPrices, *, owned: int, included: int) -> CreationCost | None:
    """What a new group costs, or ``None`` past the absolute ceiling of owned groups."""
    if owned >= max(prices.max_owned_groups, included):
        return None
    extra = owned >= included
    return CreationCost(
        coins=prices.group_create + (prices.extra_group if extra else 0), extra_group=extra
    )


@dataclass(frozen=True, slots=True)
class CapacityCost:
    coins: int
    new_limit: int  # the group's seat limit once paid (whole steps)


def capacity_cost(prices: CoinPrices, *, current_limit: int, wanted: int) -> CapacityCost | None:
    """Seats above the group's current limit are bought in whole steps; ``None`` when ``wanted``
    is above what staff allow. Nothing to pay when ``wanted`` already fits."""
    if wanted <= current_limit:
        return CapacityCost(coins=0, new_limit=current_limit)
    if wanted > prices.max_capacity or prices.capacity_step <= 0:
        return None
    steps = -(-(wanted - current_limit) // prices.capacity_step)
    new_limit = min(current_limit + steps * prices.capacity_step, prices.max_capacity)
    return CapacityCost(coins=steps * prices.capacity_step_coins, new_limit=new_limit)


def split_prize(pool: int, winners: Sequence[Sequence[UUID]]) -> tuple[dict[UUID, int], int]:
    """Share a prize pool: the same amount for each winner (a person or a team), a team's share
    split evenly between its members. Whole coins only; what doesn't divide evenly goes back to
    the funder. Returns (coins per person, coins left over)."""
    shares: dict[UUID, int] = {}
    paying = [people for people in winners if people]
    if pool <= 0 or not paying:
        return shares, max(pool, 0)
    per_winner = pool // len(paying)
    for people in paying:
        each = per_winner // len(people)
        if each <= 0:
            continue
        for person in people:
            shares[person] = shares.get(person, 0) + each
    return shares, pool - sum(shares.values())


def price_problems(prices: Mapping[str, int]) -> list[tuple[str, str]]:
    """(field, message) for a staff price change that wouldn't make sense."""
    problems: list[tuple[str, str]] = []
    for key, value in prices.items():
        if value < 0:
            problems.append((key, "Must not be negative."))
    if prices.get("capacity_step", 1) <= 0:
        problems.append(("capacity_step", "Must be at least 1."))
    if not BASE_CAPACITY <= prices.get("max_capacity", BASE_CAPACITY) <= CAPACITY_CEILING:
        problems.append(
            ("max_capacity", f"Must be between {BASE_CAPACITY} and {CAPACITY_CEILING}.")
        )
    if prices.get("reward_max", 1) < 1:
        problems.append(("reward_max", "Must be at least 1."))
    if prices.get("reward_daily_max", 1) < prices.get("reward_max", 1):
        problems.append(("reward_daily_max", "Must be at least the largest single reward."))
    if prices.get("prize_min", 1) < 1:
        problems.append(("prize_min", "Must be at least 1."))
    if prices.get("prize_max", 1) < prices.get("prize_min", 1):
        problems.append(("prize_max", "Must be at least the smallest prize."))
    return problems
