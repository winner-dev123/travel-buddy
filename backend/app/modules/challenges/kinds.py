"""What each kind of challenge needs and how its entries are scored (CHAL-017; pure).

* ``riddle``: members type an answer; judged by exact match, the AI or the organizers.
* ``trivia``: one multiple-choice question; judged at once.
* ``quiz``: 2-20 multiple-choice questions; right when at least ``pass_mark`` are.
* ``photo``: one photo on the theme in the description; the organizers judge.
* ``scavenger_hunt``: a photo of each listed item; the organizers judge.

The correct options of trivia and quiz questions are kept with the hidden answers (as
``"2"`` / ``"1,0,3"``, one index per question), never in the content members see (CHAL-008).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

KINDS: Final = ("riddle", "trivia", "quiz", "photo", "scavenger_hunt")
CHOICE_KINDS: Final = frozenset({"trivia", "quiz"})
PHOTO_KINDS: Final = frozenset({"photo", "scavenger_hunt"})

MAX_QUESTIONS: Final = 20
MIN_QUIZ_QUESTIONS: Final = 2
MIN_ITEMS: Final = 2
MAX_ITEMS: Final = 15

# The judging each kind allows: choices are scored at once; photos are seen by people.
METHODS: Final[Mapping[str, frozenset[str]]] = {
    "riddle": frozenset({"exact", "admin_review", "ai_assisted"}),
    "trivia": frozenset({"exact"}),
    "quiz": frozenset({"exact"}),
    "photo": frozenset({"admin_review"}),
    "scavenger_hunt": frozenset({"admin_review"}),
}


class KindError(ValueError):
    """A challenge whose content doesn't fit its kind; ``field`` is a JSON pointer."""

    def __init__(self, field: str, message: str) -> None:
        super().__init__(message)
        self.field = field


@dataclass(frozen=True, slots=True)
class Question:
    prompt: str
    options: tuple[str, ...]
    correct_option: int


@dataclass(frozen=True, slots=True)
class Item:
    title: str
    hint: str | None


@dataclass(frozen=True, slots=True)
class Content:
    questions: tuple[Question, ...] = ()
    items: tuple[Item, ...] = ()
    pass_mark: int | None = None

    @property
    def empty(self) -> bool:
        return not self.questions and not self.items and self.pass_mark is None


def check(kind: str, method: str, content: Content, *, has_accepted_answers: bool) -> int | None:
    """Raise :class:`KindError` when the challenge doesn't fit its kind; returns the pass mark
    for choice kinds (``None`` otherwise)."""
    if method not in METHODS[kind]:
        allowed = ", ".join(sorted(METHODS[kind]))
        raise KindError("/validation_method", f"A {kind} challenge is judged by: {allowed}.")
    if kind != "riddle" and has_accepted_answers:
        raise KindError("/accepted_answers", "Only riddles have typed answers.")
    if kind not in CHOICE_KINDS and (content.questions or content.pass_mark is not None):
        raise KindError("/content/questions", "Only trivia and quizzes have questions.")
    if kind != "scavenger_hunt" and content.items:
        raise KindError("/content/items", "Only scavenger hunts have items to find.")
    if kind == "trivia" and len(content.questions) != 1:
        raise KindError("/content/questions", "Trivia is one question.")
    if kind == "quiz" and not MIN_QUIZ_QUESTIONS <= len(content.questions) <= MAX_QUESTIONS:
        raise KindError(
            "/content/questions",
            f"A quiz has {MIN_QUIZ_QUESTIONS}-{MAX_QUESTIONS} questions.",
        )
    if kind == "scavenger_hunt" and not MIN_ITEMS <= len(content.items) <= MAX_ITEMS:
        raise KindError("/content/items", f"A scavenger hunt has {MIN_ITEMS}-{MAX_ITEMS} items.")
    for index, question in enumerate(content.questions):
        if not 0 <= question.correct_option < len(question.options):
            raise KindError(
                f"/content/questions/{index}/correct_option", "Pick one of the question's options."
            )
        if len({o.strip().casefold() for o in question.options}) != len(question.options):
            raise KindError(f"/content/questions/{index}/options", "Options must differ.")
    if kind not in CHOICE_KINDS:
        return None
    mark = content.pass_mark if content.pass_mark is not None else len(content.questions)
    if not 1 <= mark <= len(content.questions):
        raise KindError("/content/pass_mark", "The pass mark is 1 to the number of questions.")
    return mark


def answer_key(content: Content) -> str:
    """The hidden key of a choice kind: the correct option of each question, in order."""
    return ",".join(str(q.correct_option) for q in content.questions)


def parse_key(key: str) -> tuple[int, ...]:
    return tuple(int(part) for part in key.replace(" ", ",").split(",") if part)


def score(choices: Sequence[int], key: Sequence[int]) -> int:
    """How many questions an entry got right."""
    return sum(1 for chosen, right in zip(choices, key, strict=False) if chosen == right)


def public(content: Content, *, pass_mark: int | None) -> dict[str, Any] | None:
    """What members see of the content (never the correct options), as stored."""
    if content.empty:
        return None
    return {
        "questions": [{"prompt": q.prompt, "options": list(q.options)} for q in content.questions],
        "items": [{"title": i.title, "hint": i.hint} for i in content.items],
        "pass_mark": pass_mark,
    }


def with_key(stored: Mapping[str, Any] | None, key: str | None) -> Content:
    """The stored public content with the hidden key put back (editing a draft)."""
    stored = stored or {}
    correct = parse_key(key) if key else ()
    questions = tuple(
        Question(
            prompt=str(q.get("prompt", "")),
            options=tuple(str(o) for o in q.get("options") or ()),
            correct_option=correct[i] if i < len(correct) else -1,
        )
        for i, q in enumerate(stored.get("questions") or ())
    )
    items = tuple(
        Item(title=str(i.get("title", "")), hint=i.get("hint")) for i in stored.get("items") or ()
    )
    mark = stored.get("pass_mark")
    return Content(questions=questions, items=items, pass_mark=int(mark) if mark else None)


def photos_needed(kind: str, stored: Mapping[str, Any] | None) -> int:
    """How many photos an entry of a photo kind is made of."""
    if kind == "photo":
        return 1
    if kind == "scavenger_hunt":
        return len((stored or {}).get("items") or ())
    return 0
