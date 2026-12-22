"""Preference learning from explicit signals (pure; AI-010).

Only things the traveller did on purpose count: places they saved, AI trip items they kept or
removed, places they added to a trip themselves, the ratings in reviews they wrote, and the
interests and travel styles in their profile. Nothing is inferred from browsing, location or
messages. Learning needs the ``ai_personalization`` consent; a reset ignores every signal from
before it. The result is a short, human-readable list the traveller can see and reset, and the
same list biases itinerary candidates and the assistant's context.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal

SignalKind = Literal["saved", "kept", "removed", "added", "review"]

# Weight of one signal for its place category. A review counts by its rating.
WEIGHTS: Final[Mapping[SignalKind, int]] = {
    "saved": 2,
    "added": 1,
    "kept": 1,
    "removed": -2,
}
LIKE_AT: Final = 2  # score at or above which a category is "liked"
AVOID_AT: Final = -2  # score at or below which it is "avoided"
MAX_CATEGORIES: Final = 6  # per list
MAX_PROFILE_VALUES: Final = 12  # interests, travel styles each


def review_weight(rating: int) -> int:
    """4-5 stars like, 1-2 stars avoid, 3 is neutral."""
    return 2 if rating >= 4 else -2 if rating <= 2 else 0


@dataclass(frozen=True, slots=True)
class Signal:
    """One explicit action on a catalog place of ``category``."""

    kind: SignalKind
    category: str
    at: datetime
    rating: int | None = None

    @property
    def weight(self) -> int:
        if self.kind == "review":
            return review_weight(self.rating or 3)
        return WEIGHTS[self.kind]


@dataclass(frozen=True, slots=True)
class Evidence:
    saved_places: int = 0
    kept_items: int = 0
    removed_items: int = 0
    reviews: int = 0


PreferenceKind = Literal["likes_category", "avoids_category", "interest", "travel_style"]


@dataclass(frozen=True, slots=True)
class LearnedItem:
    kind: PreferenceKind
    value: str
    source: Literal["learned", "profile"]
    evidence: Evidence = Evidence()
    score: int = 0


@dataclass(frozen=True, slots=True)
class PreferenceProfile:
    items: tuple[LearnedItem, ...] = ()

    def values(self, kind: PreferenceKind) -> list[str]:
        return [item.value for item in self.items if item.kind == kind]

    @property
    def empty(self) -> bool:
        return not self.items

    def category_scores(self) -> dict[str, int]:
        """Positive for liked categories, negative for avoided ones."""
        return {
            item.value: item.score
            for item in self.items
            if item.kind in ("likes_category", "avoids_category")
        }

    def prompt_summary(self) -> dict[str, list[str]] | None:
        """What the model sees (AI-008: categories and declared values only, no places or
        dates), or ``None`` when there is nothing."""
        summary = {
            "likes": self.values("likes_category"),
            "avoids": self.values("avoids_category"),
            "interests": self.values("interest"),
            "travel_styles": self.values("travel_style"),
        }
        return {key: values for key, values in summary.items() if values} or None


_EVIDENCE_FIELD: Final[Mapping[SignalKind, str]] = {
    "saved": "saved_places",
    "added": "kept_items",
    "kept": "kept_items",
    "removed": "removed_items",
    "review": "reviews",
}


def derive(
    signals: Iterable[Signal],
    *,
    interests: Sequence[str] = (),
    travel_styles: Sequence[str] = (),
    since: datetime | None = None,
) -> PreferenceProfile:
    """The traveller's preference profile from explicit signals after ``since`` (a reset)."""
    scores: Counter[str] = Counter()
    counts: dict[str, Counter[str]] = defaultdict(Counter)
    for signal in signals:
        if since is not None and signal.at <= since:
            continue
        scores[signal.category] += signal.weight
        counts[signal.category][_EVIDENCE_FIELD[signal.kind]] += 1

    def item(category: str, kind: PreferenceKind) -> LearnedItem:
        found = counts[category]
        return LearnedItem(
            kind=kind,
            value=category,
            source="learned",
            evidence=Evidence(
                saved_places=found["saved_places"],
                kept_items=found["kept_items"],
                removed_items=found["removed_items"],
                reviews=found["reviews"],
            ),
            score=scores[category],
        )

    ranked = sorted(scores.items(), key=lambda entry: (-abs(entry[1]), entry[0]))
    likes = [c for c, score in ranked if score >= LIKE_AT][:MAX_CATEGORIES]
    avoids = [c for c, score in ranked if score <= AVOID_AT][:MAX_CATEGORIES]
    items = [item(c, "likes_category") for c in likes] + [
        item(c, "avoids_category") for c in avoids
    ]
    items += [
        LearnedItem(kind="interest", value=value, source="profile")
        for value in _unique(interests)[:MAX_PROFILE_VALUES]
    ]
    items += [
        LearnedItem(kind="travel_style", value=value, source="profile")
        for value in _unique(travel_styles)[:MAX_PROFILE_VALUES]
    ]
    return PreferenceProfile(tuple(items))


def _unique(values: Sequence[str]) -> list[str]:
    return list(dict.fromkeys(v.strip() for v in values if v.strip()))


def rank_by_preference[T](
    candidates: Sequence[T], profile: PreferenceProfile, category: Callable[[T], str | None]
) -> list[T]:
    """Candidates with liked categories first and avoided ones last; otherwise the catalog's own
    order (popularity) is kept (a stable sort)."""
    scores = profile.category_scores()
    if not scores:
        return list(candidates)
    return sorted(candidates, key=lambda candidate: -scores.get(category(candidate) or "", 0))
