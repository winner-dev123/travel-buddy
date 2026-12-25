"""The OSM ``opening_hours`` forms the apps can check against the clock (DEST-003)."""

from __future__ import annotations

import pytest

from app.modules.destinations.opening_hours import parse_week, pick_element

TEN_SIX = (("10:00", "18:00"),)


def test_days_off_and_ranges() -> None:
    parsed = parse_week("Mo off; Tu-Su 10:00-18:00")
    assert parsed is not None
    assert parsed.week == ((), *([TEN_SIX] * 6))
    assert parsed.holidays_vary is False


def test_split_days_additional_rules_and_holidays() -> None:
    parsed = parse_week("Mo-Fr 09:00-12:00,13:00-18:00, Sa 10:00-14:00; PH off")
    assert parsed is not None
    assert parsed.week[0] == (("09:00", "12:00"), ("13:00", "18:00"))
    assert parsed.week[5] == (("10:00", "14:00"),)
    assert parsed.week[6] == ()
    assert parsed.holidays_vary is True


def test_day_lists_later_rules_win_and_no_selector_means_every_day() -> None:
    parsed = parse_week("Mo,We 10:00-12:00")
    assert parsed is not None
    assert [bool(day) for day in parsed.week] == [True, False, True, False, False, False, False]
    parsed = parse_week("10:00-18:00; Mo off")
    assert parsed is not None
    assert parsed.week == ((), *([TEN_SIX] * 6))


def test_past_midnight_wrapping_days_and_always_open() -> None:
    parsed = parse_week("Fr-Mo 18:00-02:00")
    assert parsed is not None
    assert [bool(day) for day in parsed.week] == [True, False, False, False, True, True, True]
    parsed = parse_week("Mo-Fr 08:00-26:00")
    assert parsed is not None
    assert parsed.week[0] == (("08:00", "02:00"),)
    parsed = parse_week("24/7")
    assert parsed is not None
    assert parsed.week == ((("00:00", "24:00"),),) * 7


def test_holiday_days_in_a_selector_keep_the_week_days() -> None:
    parsed = parse_week("Su,PH 10:00-16:00")
    assert parsed is not None
    assert parsed.week[6] == (("10:00", "16:00"),)
    assert parsed.holidays_vary is True


def test_closures_on_dates_count_like_holidays() -> None:
    parsed = parse_week("Tu-Su 08:15-18:30; Mo off; Jan 1 off; Dec 25 off")
    assert parsed is not None
    assert parsed.week[0] == ()
    assert parsed.week[1] == (("08:15", "18:30"),)
    assert parsed.holidays_vary is True
    parsed = parse_week("Mo-Su 10:30-17:30; Sa 10:30-19:00; Dec 25 off; Nov Th[4] off")
    assert parsed is not None
    assert parsed.week[5] == (("10:30", "19:00"),)
    assert parsed.holidays_vary is True
    # Opening on dates (seasons) still needs reading as published.
    assert parse_week("Tu-Su 10:00-18:00; Jul-Aug Th 10:00-20:00") is None


@pytest.mark.parametrize(
    "text",
    [
        None,
        "",
        "Apr-Oct Mo-Su 09:00-19:00",
        "sunrise-sunset",
        "Mo-Fr 10:00+",
        'Mo-Fr 10:00-18:00 "by appointment"',
        "Mo-Fr 10:00-18:00 || by appointment",
        "Mo[1] 10:00-12:00",
        "Mo-Fr",
        "Mo-Fr 25:00-26:00",
        "Mo-Fr 10:00-10:00",
        "mo-fr 10:00-18:00",
    ],
)
def test_other_forms_are_left_as_published(text: str | None) -> None:
    assert parse_week(text) is None


def test_the_element_with_hours_is_picked_and_bad_websites_dropped() -> None:
    picked = pick_element(
        [
            {"type": "way", "id": 1, "tags": {"name": "Gift shop"}},
            {"type": "node", "id": 2, "tags": {"phone": "+41 1"}},
            {
                "type": "node",
                "id": 3,
                "tags": {"opening_hours": "24/7", "website": "javascript:alert(1)"},
            },
        ]
    )
    assert picked is not None
    assert picked.element == "node/3"
    assert picked.opening_hours == "24/7"
    assert picked.website is None
    assert pick_element([]) is None
    first = pick_element([{"type": "way", "id": 9, "tags": {"contact:website": "https://a.org"}}])
    assert first is not None
    assert first.website == "https://a.org"
