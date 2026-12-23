"""Coin rules (ADR-0042): group costs, seats, prize splits and staff price checks."""

from __future__ import annotations

import uuid

from app.modules.wallet.domain import (
    DEFAULT_PRICES,
    CoinPrices,
    capacity_cost,
    creation_cost,
    price_problems,
    split_prize,
)


def test_a_group_inside_the_plan_costs_the_fee() -> None:
    cost = creation_cost(DEFAULT_PRICES, owned=3, included=10)
    assert cost is not None
    assert (cost.coins, cost.extra_group) == (100, False)


def test_groups_past_the_plan_cost_extra_up_to_the_ceiling() -> None:
    cost = creation_cost(DEFAULT_PRICES, owned=10, included=10)
    assert cost is not None
    assert (cost.coins, cost.extra_group) == (600, True)
    assert creation_cost(DEFAULT_PRICES, owned=29, included=10) is not None
    assert creation_cost(DEFAULT_PRICES, owned=30, included=10) is None


def test_a_plan_that_includes_more_than_the_ceiling_keeps_its_groups() -> None:
    cost = creation_cost(CoinPrices(max_owned_groups=5), owned=7, included=10)
    assert cost is not None
    assert not cost.extra_group


def test_free_groups_when_staff_set_no_fee() -> None:
    cost = creation_cost(CoinPrices(group_create=0), owned=0, included=10)
    assert cost is not None
    assert cost.coins == 0


def test_seats_are_bought_in_whole_steps() -> None:
    cost = capacity_cost(DEFAULT_PRICES, current_limit=50, wanted=60)
    assert cost is not None
    assert (cost.coins, cost.new_limit) == (250, 100)
    cost = capacity_cost(DEFAULT_PRICES, current_limit=50, wanted=101)
    assert cost is not None
    assert (cost.coins, cost.new_limit) == (500, 150)


def test_seats_already_paid_for_cost_nothing() -> None:
    cost = capacity_cost(DEFAULT_PRICES, current_limit=100, wanted=80)
    assert cost is not None
    assert (cost.coins, cost.new_limit) == (0, 100)


def test_seats_above_the_maximum_are_refused() -> None:
    assert capacity_cost(DEFAULT_PRICES, current_limit=50, wanted=201) is None


def test_the_last_step_stops_at_the_maximum() -> None:
    prices = CoinPrices(capacity_step=50, max_capacity=120)
    cost = capacity_cost(prices, current_limit=100, wanted=120)
    assert cost is not None
    assert (cost.coins, cost.new_limit) == (250, 120)


def test_a_prize_is_shared_evenly_between_winners() -> None:
    a, b, c = (uuid.uuid4() for _ in range(3))
    shares, left = split_prize(100, [[a], [b], [c]])
    assert shares == {a: 33, b: 33, c: 33}
    assert left == 1  # back to whoever put the prize up


def test_a_team_share_is_split_between_its_members() -> None:
    solo, x, y = (uuid.uuid4() for _ in range(3))
    shares, left = split_prize(101, [[solo], [x, y]])
    assert shares == {solo: 50, x: 25, y: 25}
    assert left == 1


def test_no_winners_means_the_whole_prize_goes_back() -> None:
    assert split_prize(500, []) == ({}, 500)
    assert split_prize(500, [[]]) == ({}, 500)  # a team with nobody left


def test_a_person_in_two_winning_entries_gets_both_shares() -> None:
    a, b = uuid.uuid4(), uuid.uuid4()
    shares, left = split_prize(90, [[a], [a, b]])
    assert shares == {a: 45 + 22, b: 22}
    assert left == 1


def test_staff_prices_must_make_sense() -> None:
    good = {
        "group_create": 100,
        "extra_group": 500,
        "max_owned_groups": 30,
        "capacity_step": 50,
        "capacity_step_coins": 250,
        "max_capacity": 200,
        "reward_max": 10_000,
        "reward_daily_max": 50_000,
        "prize_min": 10,
        "prize_max": 100_000,
    }
    assert price_problems(good) == []
    assert [f for f, _ in price_problems({**good, "max_capacity": 40})] == ["max_capacity"]
    assert [f for f, _ in price_problems({**good, "reward_daily_max": 5})] == ["reward_daily_max"]
    assert [f for f, _ in price_problems({**good, "prize_max": 5})] == ["prize_max"]
