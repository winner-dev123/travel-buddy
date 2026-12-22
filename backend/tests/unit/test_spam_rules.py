"""Spam rules for new accounts and repeated posts (pure; SAFE-005)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from app.core.errors import AppError, ErrorCode
from app.modules.trust_safety.domain import (
    NEW_ACCOUNT_MAX_LINKS,
    count_links,
    is_new_account,
    post_fingerprint,
    too_many_links,
)
from app.modules.trust_safety.service import ensure_link_allowance

pytestmark = pytest.mark.req("SAFE-005")

NOW = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("text", "links"),
    [
        ("", 0),
        (None, 0),
        ("Sunset at Miradouro da Graça, 3.5 stars, e.g. bring water", 0),
        ("Book here: https://example.com/tours", 1),
        ("www.cheap-flights.net and http://spam.example.org/x", 2),
        ("bit.ly/abc and t.co/x and example.com", 3),
        ("Lisbon.Great view...really", 0),
    ],
)
def test_links_are_counted_as_people_type_them(text: str | None, links: int) -> None:
    assert count_links(text) == links


def test_only_accounts_younger_than_a_week_are_limited() -> None:
    two_links = "see https://a.example.com and https://b.example.com"
    assert NEW_ACCOUNT_MAX_LINKS == 1
    assert is_new_account(NOW - timedelta(days=6, hours=23), NOW)
    assert not is_new_account(NOW - timedelta(days=7), NOW)
    assert not is_new_account(None, NOW)
    assert too_many_links(two_links, account_created_at=NOW - timedelta(days=1), now=NOW)
    assert not too_many_links(two_links, account_created_at=NOW - timedelta(days=8), now=NOW)
    assert not too_many_links(
        "one https://a.example.com", account_created_at=NOW - timedelta(days=1), now=NOW
    )


def test_the_link_limit_is_a_clear_problem() -> None:
    with pytest.raises(AppError) as raised:
        ensure_link_allowance(
            "https://a.example.com https://b.example.com",
            account_created_at=NOW - timedelta(hours=1),
            now=NOW,
            field="/body",
        )
    assert raised.value.code == ErrorCode.LINK_LIMIT_EXCEEDED
    assert raised.value.status == 422
    assert raised.value.extensions == {"max_links": 1}
    assert raised.value.errors is not None
    assert raised.value.errors[0].field == "/body"


def test_near_identical_posts_share_a_fingerprint() -> None:
    original = post_fingerprint("Best pastéis in Belém!", ["b", "a"])
    assert post_fingerprint("  best PASTEIS in belem ", ["a", "b"]) == original
    assert post_fingerprint("Best pastéis in Belém!", ["a"]) != original  # other photos
    assert post_fingerprint("Best pastéis in Lisbon!", ["a", "b"]) != original
    assert post_fingerprint(None, []) == post_fingerprint("", [])
