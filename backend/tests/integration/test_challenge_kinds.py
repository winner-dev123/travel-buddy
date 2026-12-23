"""The five kinds of group games: riddle, trivia, quiz, photo and scavenger hunt (CHAL-017)."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app.core.config import AppEnv
from app.core.time import FixedClock
from app.main import create_app
from app.modules.media.config import MediaSettings
from tests.conftest import make_identity_settings, make_settings
from tests.contract_schemas import assert_matches_contract
from tests.integration.conftest import LiveApp, db_scalar
from tests.integration.test_billing import _seed_products
from tests.integration.test_challenges import (
    _create,
    _judge,
    _setup,
    _started,
    _winner_ids,
)
from tests.integration.test_destinations import catalog  # noqa: F401 - module-scoped fixture
from tests.integration.test_groups import _join
from tests.integration.test_identity_flows import _auth
from tests.integration.test_media import _finalize, _upload
from tests.integration.test_posts import CRON, _problem
from tests.unit.test_media_processing import jpeg_with_gps

pytestmark = [pytest.mark.integration, pytest.mark.req("CHAL-017")]


@pytest.fixture
def games(catalog: str) -> Iterator[LiveApp]:  # noqa: F811
    """Premium groups (dev billing) with local media storage for photo entries."""

    async def ok() -> bool:
        return True

    _seed_products(catalog)
    clock = FixedClock(datetime.now(tz=UTC).replace(microsecond=0))
    application = create_app(
        make_settings(
            database_url=catalog,
            dev_idp_enabled=True,
            dev_billing_enabled=True,
            cron_secret=SecretStr(CRON),
        ),
        identity_settings=make_identity_settings(),
        media_settings=MediaSettings(
            _env_file=None,  # type: ignore[call-arg]
            app_env=AppEnv.TEST,
            media_storage="local",
            media_local_base_url="http://testserver",
        ),
        readiness_checks={"db": ok},
        clock=clock,
    )
    with TestClient(application, raise_server_exceptions=False) as client:
        yield LiveApp(client=client, clock=clock, db_url=catalog)


def _question(prompt: str, correct: int, *options: str) -> dict[str, Any]:
    return {
        "prompt": prompt,
        "options": list(options or ("A", "B", "C")),
        "correct_option": correct,
    }


TRIVIA: dict[str, Any] = {
    "kind": "trivia",
    "title": "Which river?",
    "description": "Lisbon sits on the mouth of which river?",
    "validation_method": "exact",
    "attempt_cooldown_seconds": 0,
    "accepted_answers": None,
    "normalization": {},
    "content": {"questions": [_question("Which river?", 1, "Douro", "Tagus", "Mondego")]},
}

QUIZ: dict[str, Any] = {
    "kind": "quiz",
    "title": "Lisbon quiz",
    "description": "Three questions about the city. Two right answers win.",
    "validation_method": "exact",
    "accepted_answers": None,
    "normalization": {},
    "content": {
        "questions": [
            _question("Which river?", 1, "Douro", "Tagus"),
            _question("Which tram is famous?", 2, "12", "15", "28"),
            _question("Which tower guards the river?", 0, "Belém", "Eiffel", "Pisa"),
        ],
        "pass_mark": 2,
    },
}

PHOTO: dict[str, Any] = {
    "kind": "photo",
    "title": "Best sunset",
    "description": "Your best sunset over the river this week.",
    "validation_method": "admin_review",
    "accepted_answers": None,
    "normalization": {},
}

HUNT: dict[str, Any] = {
    "kind": "scavenger_hunt",
    "title": "Alfama hunt",
    "description": "Find and photograph each of these in Alfama.",
    "validation_method": "admin_review",
    "accepted_answers": None,
    "normalization": {},
    "content": {
        "items": [
            {"title": "A blue azulejo", "hint": "Look at the doorways"},
            {"title": "A tram stop"},
        ]
    },
}


def _enter(live: LiveApp, token: str, challenge_id: str, **body: Any) -> Any:
    return live.client.post(
        f"/v1/challenges/{challenge_id}/submissions",
        headers={**_auth(token), "Idempotency-Key": str(uuid.uuid4())},
        json=body,
    )


def _photo(live: LiveApp, token: str, purpose: str = "challenge") -> str:
    """An uploaded and finalized photo, as the app sends it."""
    media_id = _upload(live, token, jpeg_with_gps(64, 64), purpose=purpose)
    assert _finalize(live, token, media_id).status_code in (200, 202)
    return media_id


def _judged(live: LiveApp, token: str, challenge_id: str, scope: str = "all") -> dict[str, Any]:
    """Each submission by id, as ``token`` sees them."""
    listed = live.client.get(
        f"/v1/challenges/{challenge_id}/submissions", headers=_auth(token), params={"scope": scope}
    )
    assert listed.status_code == 200, listed.text
    for row in listed.json()["data"]:
        assert_matches_contract(row, "ChallengeSubmission")
    return {row["id"]: row for row in listed.json()["data"]}


def test_trivia_is_scored_at_once_and_never_shows_the_right_option(
    games: LiveApp,
) -> None:
    admin, member, group = _setup(games)
    created = _create(games, admin, group, **TRIVIA)
    assert created.status_code == 201, created.text
    view = created.json()
    assert_matches_contract(view, "ChallengeManagerView")
    assert view["kind"] == "trivia"
    assert view["content"]["questions"] == [
        {"prompt": "Which river?", "options": ["Douro", "Tagus", "Mondego"]}
    ]
    assert "correct_option" not in created.text

    cid = _started(games, admin, group, **TRIVIA)
    seen = games.client.get(f"/v1/challenges/{cid}", headers=_auth(member))
    assert seen.status_code == 200, seen.text
    assert_matches_contract(seen.json(), "Challenge")
    assert seen.json()["content"]["questions"][0]["options"] == ["Douro", "Tagus", "Mondego"]
    assert "correct_option" not in seen.text

    _problem(_enter(games, member, cid, answer="Tagus"), 422, "validation_failed")
    _problem(_enter(games, member, cid, choices=[0, 1]), 422, "validation_failed")
    _problem(_enter(games, member, cid, choices=[3]), 422, "validation_failed")
    wrong = _enter(games, member, cid, choices=[0])
    assert wrong.status_code == 201, wrong.text
    assert_matches_contract(wrong.json(), "SubmissionResult")
    assert wrong.json()["evaluation_status"] == "incorrect"
    assert "score" not in wrong.json()  # players learn right or wrong, nothing more (CHAL-005)

    right = _enter(games, member, cid, choices=[1])
    assert right.status_code == 201, right.text
    assert right.json()["evaluation_status"] == "correct"
    judged = _judged(games, admin, cid)
    assert judged[right.json()["submission_id"]]["score"] == 1
    assert judged[wrong.json()["submission_id"]]["score"] == 0
    assert judged[right.json()["submission_id"]]["answer_text"] == "1"
    mine = _judged(games, member, cid, scope="mine")
    assert {row["score"] for row in mine.values()} == {None}
    member_id = db_scalar(
        games.db_url,
        "SELECT submitted_by FROM challenge_submissions WHERE id = :s",
        s=right.json()["submission_id"],
    )
    assert _winner_ids(games, admin, cid) == [str(member_id)]


def test_a_quiz_needs_its_pass_mark(games: LiveApp) -> None:
    admin, member, group = _setup(games)
    other, _ = _join(games, admin, group)
    cid = _started(games, admin, group, **QUIZ)

    one = _enter(games, member, cid, choices=[1, 0, 1])
    assert one.status_code == 201, one.text
    assert one.json()["evaluation_status"] == "incorrect"
    two = _enter(games, other, cid, choices=[1, 2, 1])
    assert two.json()["evaluation_status"] == "correct"
    judged = _judged(games, admin, cid)
    assert judged[one.json()["submission_id"]]["score"] == 1
    assert judged[two.json()["submission_id"]]["score"] == 2
    _problem(_enter(games, member, cid, choices=[1, 2]), 422, "validation_failed")

    # Organizers can change the key of a draft only; the key is never in any view.
    managed = games.client.get(f"/v1/challenges/{cid}", headers=_auth(admin))
    assert "correct_option" not in managed.text
    assert managed.json()["content"]["pass_mark"] == 2


@pytest.mark.parametrize(
    ("overrides", "pointer"),
    [
        ({**TRIVIA, "content": {"questions": []}}, "/content/questions"),
        ({**TRIVIA, "validation_method": "admin_review"}, "/validation_method"),
        ({**TRIVIA, "accepted_answers": ["Tagus"]}, "/accepted_answers"),
        (
            {**TRIVIA, "content": {"questions": [_question("Which river?", 3, "Douro", "Tagus")]}},
            "/content/questions/0/correct_option",
        ),
        (
            {**TRIVIA, "content": {"questions": [_question("Which?", 0, "Tagus", "tagus ")]}},
            "/content/questions/0/options",
        ),
        ({**QUIZ, "content": {**QUIZ["content"], "pass_mark": 4}}, "/content/pass_mark"),
        (
            {**QUIZ, "content": {"questions": QUIZ["content"]["questions"][:1]}},
            "/content/questions",
        ),
        ({**PHOTO, "content": HUNT["content"]}, "/content/items"),
        ({**PHOTO, "validation_method": "exact"}, "/validation_method"),
        ({**HUNT, "content": {"items": HUNT["content"]["items"][:1]}}, "/content/items"),
        ({**HUNT, "content": {"questions": TRIVIA["content"]["questions"]}}, "/content/questions"),
    ],
)
def test_content_must_fit_the_kind(games: LiveApp, overrides: dict[str, Any], pointer: str) -> None:
    admin, _, group = _setup(games)
    problem = _problem(_create(games, admin, group, **overrides), 422, "validation_failed")
    assert pointer in str(problem), problem


def test_photo_entries_are_judged_by_the_organizers_who_see_the_photo(games: LiveApp) -> None:
    admin, member, group = _setup(games)
    cid = _started(games, admin, group, **PHOTO)

    _problem(_enter(games, member, cid, answer="A sunset"), 422, "validation_failed")
    post_photo = _photo(games, member, purpose="post")
    _problem(_enter(games, member, cid, media_ids=[post_photo]), 422, "validation_failed")
    photo = _photo(games, member)
    _problem(
        _enter(games, member, cid, media_ids=[photo, _photo(games, member)]),
        422,
        "validation_failed",
    )
    entered = _enter(games, member, cid, media_ids=[photo], answer="  From Miradouro  ")
    assert entered.status_code == 201, entered.text
    assert entered.json()["evaluation_status"] == "pending"

    [row] = _judged(games, admin, cid).values()
    assert [m["id"] for m in row["media"]] == [photo]
    assert row["answer_text"] == "From Miradouro"

    judged = _judge(games, admin, cid, entered.json()["submission_id"], "correct")
    assert judged.status_code == 200, judged.text
    assert judged.json()["evaluation_status"] == "correct"
    assert len(_winner_ids(games, admin, cid)) == 1


def test_a_scavenger_hunt_takes_a_photo_of_each_item(games: LiveApp) -> None:
    admin, member, group = _setup(games)
    cid = _started(games, admin, group, **HUNT)
    seen = games.client.get(f"/v1/challenges/{cid}", headers=_auth(member)).json()
    assert [i["title"] for i in seen["content"]["items"]] == ["A blue azulejo", "A tram stop"]
    assert seen["content"]["items"][0]["hint"] == "Look at the doorways"

    first = _photo(games, member)
    _problem(_enter(games, member, cid, media_ids=[first]), 422, "validation_failed")
    _problem(_enter(games, member, cid, media_ids=[first, first]), 422, "validation_failed")
    second = _photo(games, member)
    entered = _enter(games, member, cid, media_ids=[first, second])
    assert entered.status_code == 201, entered.text
    assert entered.json()["evaluation_status"] == "pending"
    [mine] = _judged(games, member, cid, scope="mine").values()
    assert [m["id"] for m in mine["media"]] == [first, second]


def test_riddles_still_take_typed_answers_only(games: LiveApp) -> None:
    admin, member, group = _setup(games)
    cid = _started(games, admin, group)
    _problem(_enter(games, member, cid, choices=[0]), 422, "validation_failed")
    _problem(
        _enter(games, member, cid, media_ids=[_photo(games, member)]), 422, "validation_failed"
    )
    right = _enter(games, member, cid, answer="Belém Tower")
    assert right.status_code == 201, right.text
    assert right.json()["evaluation_status"] == "correct"
    row = _judged(games, admin, cid)[right.json()["submission_id"]]
    assert (row["score"], row["media"]) == (None, [])
