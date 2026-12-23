"""Challenge API shapes (contract ``CreateChallengeRequest``, ``Challenge``,
``ChallengeManagerView`` …). Member views never carry answers or unreleased hints (CHAL-008)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.pagination import PageInfo
from app.modules.media.schemas import MediaRef
from app.modules.profiles.schemas import UserSummary

ChallengeKind = Literal["riddle", "trivia", "quiz", "photo", "scavenger_hunt"]
SolvingMode = Literal["individual", "team"]
ValidationMethod = Literal["exact", "admin_review", "ai_assisted"]
WinnerPolicy = Literal["first_correct", "first_n_correct", "all_correct", "admin_selects"]
ChallengeStatus = Literal["draft", "scheduled", "active", "judging", "completed", "cancelled"]
RewardType = Literal["badge", "achievement", "discount_code", "promotional"]
FulfillmentOwner = Literal["platform", "group_admin", "sponsor"]
EvaluationStatus = Literal["pending", "correct", "incorrect", "needs_review", "void"]


class _Request(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _Out(BaseModel):
    model_config = ConfigDict(frozen=True)


class AnswerNormalization(_Request):
    case_fold: bool = True
    strip_accents: bool = True
    strip_punctuation: bool = True
    collapse_whitespace: bool = True
    strip_articles: list[str] = Field(default_factory=list, max_length=10)


class QuestionInput(_Request):
    """A multiple-choice question of a trivia or quiz challenge; ``correct_option`` is hidden."""

    prompt: str = Field(min_length=3, max_length=300)
    options: list[Annotated[str, Field(min_length=1, max_length=120)]] = Field(
        min_length=2, max_length=6
    )
    correct_option: int = Field(ge=0, le=5)


class ItemInput(_Request):
    """Something to find and photograph in a scavenger hunt."""

    title: str = Field(min_length=2, max_length=120)
    hint: str | None = Field(default=None, max_length=300)


class ChallengeContentInput(_Request):
    """The kind's own content (CHAL-017): trivia has one question, a quiz 2-20 (right when at
    least ``pass_mark`` are; all by default), a scavenger hunt 2-15 items."""

    questions: list[QuestionInput] = Field(default_factory=list, max_length=20)
    items: list[ItemInput] = Field(default_factory=list, max_length=15)
    pass_mark: int | None = Field(default=None, ge=1, le=20)


class QuestionOut(_Out):
    prompt: str
    options: list[str]


class ItemOut(_Out):
    title: str
    hint: str | None


class ChallengeContentOut(_Out):
    """What members see of the content: never which option is correct (CHAL-008)."""

    questions: list[QuestionOut]
    items: list[ItemOut]
    pass_mark: int | None


class HintInput(_Request):
    body: str = Field(min_length=1, max_length=500)
    release_at: datetime | None = None


class CreateRewardRequest(_Request):
    reward_type: RewardType
    title: str = Field(min_length=2, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    badge_key: str | None = Field(default=None, max_length=60)
    sponsor_name: str | None = Field(default=None, max_length=100)
    quantity: int = Field(ge=1, le=100)
    eligibility_rules: str | None = Field(default=None, max_length=2000)
    terms_url: str | None = Field(default=None, max_length=500)
    fulfillment_owner: FulfillmentOwner


class CreateChallengeRequest(_Request):
    kind: ChallengeKind
    title: str = Field(min_length=3, max_length=100)
    description: str = Field(min_length=10, max_length=4000)
    media_id: uuid.UUID | None = None
    solving_mode: SolvingMode
    validation_method: ValidationMethod
    accepted_answers: list[str] | None = Field(default=None, min_length=1, max_length=20)
    content: ChallengeContentInput | None = None
    normalization: AnswerNormalization = Field(default_factory=AnswerNormalization)
    hints: list[HintInput] = Field(default_factory=list, max_length=10)
    starts_at: datetime
    ends_at: datetime
    max_attempts: int = Field(ge=1, le=20)
    attempt_cooldown_seconds: int = Field(default=30, ge=0, le=3600)
    winner_policy: WinnerPolicy
    max_winners: int = Field(default=1, ge=1, le=50)
    prize_description: str | None = Field(default=None, max_length=500)
    # Coins split between the winners; taken from whoever publishes (ADR-0042).
    coin_prize: int | None = Field(default=None, ge=1)
    rewards: list[CreateRewardRequest] = Field(default_factory=list, max_length=5)
    participation_rules: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def _rules(self) -> Self:
        if self.starts_at >= self.ends_at:
            raise ValueError("starts_at must be before ends_at")
        if (
            self.kind == "riddle"
            and self.validation_method != "admin_review"
            and not self.accepted_answers
        ):
            raise ValueError("accepted_answers are required unless answers are reviewed by admins")
        if any(not answer.strip() or len(answer) > 200 for answer in self.accepted_answers or []):
            raise ValueError("accepted answers are 1-200 characters")
        return self


class UpdateChallengeRequest(_Request):
    title: str | None = Field(default=None, min_length=3, max_length=100)
    description: str | None = Field(default=None, min_length=10, max_length=4000)
    media_id: uuid.UUID | None = None
    accepted_answers: list[str] | None = Field(default=None, min_length=1, max_length=20)
    content: ChallengeContentInput | None = None
    normalization: AnswerNormalization | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    max_attempts: int | None = Field(default=None, ge=1, le=20)
    attempt_cooldown_seconds: int | None = Field(default=None, ge=0, le=3600)
    winner_policy: WinnerPolicy | None = None
    max_winners: int | None = Field(default=None, ge=1, le=50)
    prize_description: str | None = Field(default=None, max_length=500)
    participation_rules: str | None = Field(default=None, max_length=2000)
    coin_prize: int | None = Field(default=None, ge=1)  # drafts only; null removes it
    # Drafts only (CHAL-002, CHAL-006, CHAL-012): each list replaces the current one.
    validation_method: ValidationMethod | None = None
    hints: list[HintInput] | None = Field(default=None, max_length=10)
    rewards: list[CreateRewardRequest] | None = Field(default=None, max_length=5)

    @model_validator(mode="after")
    def _not_null(self) -> Self:
        for name in ("validation_method", "hints", "rewards", "content"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} can't be null")
        if any(not answer.strip() or len(answer) > 200 for answer in self.accepted_answers or []):
            raise ValueError("accepted answers are 1-200 characters")
        return self


class CancelRequest(_Request):
    reason: str = Field(min_length=3, max_length=500)


class ChallengeHintOut(_Out):
    id: uuid.UUID
    sort_order: int
    body: str
    released_at: datetime


class ManagedHint(_Out):
    id: uuid.UUID
    sort_order: int
    body: str
    release_at: datetime | None


class HintList(_Out):
    data: list[ChallengeHintOut]


class BadgeSummary(_Out):
    id: uuid.UUID
    key: str
    name: str
    icon: MediaRef | None = None


class RewardSummary(_Out):
    id: uuid.UUID
    reward_type: RewardType
    title: str
    description: str | None
    sponsor_name: str | None
    quantity: int
    terms_url: str | None


class RewardDetail(_Out):
    id: uuid.UUID
    challenge_id: uuid.UUID
    reward_type: RewardType
    title: str
    description: str | None
    badge: BadgeSummary | None
    sponsor_name: str | None
    quantity: int
    eligibility_rules: str | None
    terms_url: str | None
    fulfillment_owner: FulfillmentOwner
    requires_platform_review: bool
    review_status: Literal["not_required", "pending", "approved", "rejected"]
    created_at: datetime


class AdminChallengeReward(RewardDetail):
    """Contract ``AdminChallengeReward``: a reward awaiting (or past) platform review, with the
    challenge it belongs to (CHAL-014)."""

    group_id: uuid.UUID
    challenge_title: str
    challenge_status: str
    challenge_starts_at: datetime


class Participation(_Out):
    attempts_used: int
    attempts_remaining: int
    next_attempt_at: datetime | None
    team_id: uuid.UUID | None
    is_captain: bool
    status: Literal["active", "disqualified", "withdrawn"]


class ChallengeOut(_Out):
    id: uuid.UUID
    group_id: uuid.UUID
    kind: ChallengeKind
    title: str
    description: str
    content: ChallengeContentOut | None
    media: MediaRef | None
    solving_mode: SolvingMode
    validation_method: ValidationMethod
    max_attempts: int
    attempt_cooldown_seconds: int
    winner_policy: WinnerPolicy
    max_winners: int
    prize_description: str | None
    coin_prize: int | None = None
    rewards: list[RewardSummary]
    participation_rules: str | None
    starts_at: datetime
    ends_at: datetime
    status: ChallengeStatus
    published_at: datetime | None
    results_published_at: datetime | None
    rules_version: int
    hints: list[ChallengeHintOut]
    my_participation: Participation | None


class ChallengeManagerView(ChallengeOut):
    all_hints: list[ManagedHint]
    normalization: AnswerNormalization
    answer_count: int
    participant_count: int
    pending_review_count: int
    reward_details: list[RewardDetail]
    version: int


class ChallengePage(_Out):
    data: list[ChallengeOut]
    page: PageInfo


class CreateTeamRequest(_Request):
    name: str = Field(min_length=2, max_length=40)


class ChallengeTeamOut(_Out):
    id: uuid.UUID
    challenge_id: uuid.UUID
    name: str
    captain: UserSummary | None
    members: list[UserSummary]
    conversation_id: uuid.UUID | None
    created_at: datetime


class ChallengeTeamPage(_Out):
    data: list[ChallengeTeamOut]
    page: PageInfo


class SubmitAnswerRequest(_Request):
    """By kind: a riddle's ``answer``; trivia and quiz ``choices`` (an option index per question);
    a photo challenge's one photo, a scavenger hunt's photo per item (``media_ids``, uploaded as
    ``challenge`` media, in the items' order), each with an optional caption in ``answer``."""

    answer: str | None = Field(default=None, min_length=1, max_length=500)
    choices: list[Annotated[int, Field(ge=0, le=5)]] | None = Field(
        default=None, min_length=1, max_length=20
    )
    media_ids: list[uuid.UUID] | None = Field(default=None, min_length=1, max_length=15)
    team_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _something(self) -> Self:
        if self.answer is None and self.choices is None and self.media_ids is None:
            raise ValueError("send an answer, choices or photos")
        if self.choices is not None and (self.answer is not None or self.media_ids is not None):
            raise ValueError("choices go alone")
        return self


class SubmissionResult(_Out):
    """No feedback beyond the evaluation status (CHAL-005)."""

    submission_id: uuid.UUID
    attempt_no: int
    evaluation_status: EvaluationStatus
    attempts_remaining: int
    next_attempt_at: datetime | None
    is_provisional_winner: bool


class ChallengeSubmissionOut(_Out):
    """``ai_confidence`` and ``ai_rationale`` are filled for judges only."""

    id: uuid.UUID
    challenge_id: uuid.UUID
    submitted_by: UserSummary | None
    team_id: uuid.UUID | None
    attempt_no: int
    answer_text: str
    # Photo and scavenger-hunt entries: the photos (scavenger hunt: in the items' order).
    media: list[MediaRef] = Field(default_factory=list)
    # Quiz entries, for judges: how many questions were answered right.
    score: int | None = None
    evaluation_status: EvaluationStatus
    evaluator: Literal["exact", "ai", "admin"] | None
    ai_confidence: float | None = None
    ai_rationale: str | None = None
    rules_version: int
    submitted_at: datetime
    evaluated_at: datetime | None


class JudgeSubmissionRequest(_Request):
    evaluation_status: Literal["correct", "incorrect", "void"]
    note: str | None = Field(default=None, max_length=500)


class AcceptedAnswerOut(_Out):
    id: uuid.UUID
    answer_display: str
    answer_normalized: str


class AcceptedAnswerList(_Out):
    data: list[AcceptedAnswerOut]


class ChallengeSubmissionPage(_Out):
    data: list[ChallengeSubmissionOut]
    page: PageInfo


class WinnerTeam(_Out):
    id: uuid.UUID
    name: str


class ChallengeWinnerOut(_Out):
    id: uuid.UUID
    rank: int
    user: UserSummary | None
    team: WinnerTeam | None
    status: Literal["provisional", "confirmed", "revoked"]
    determined_by: Literal["system", "admin"]
    determined_at: datetime


class WinnerActionRequest(_Request):
    note: str | None = Field(default=None, max_length=500)


class CreateDisputeRequest(_Request):
    submission_id: uuid.UUID | None = None
    reason: str = Field(min_length=10, max_length=1000)


class ResolveDisputeRequest(_Request):
    status: Literal["upheld", "rejected"]
    resolution_note: str = Field(min_length=3, max_length=1000)


class ChallengeDisputeOut(_Out):
    id: uuid.UUID
    challenge_id: uuid.UUID
    raised_by: UserSummary | None
    submission_id: uuid.UUID | None
    reason: str
    status: Literal["open", "upheld", "rejected"]
    resolution_note: str | None
    created_at: datetime
    resolved_at: datetime | None


class ChallengeDisputePage(_Out):
    data: list[ChallengeDisputeOut]
    page: PageInfo


FulfillmentStatus = Literal["pending", "issued", "delivered", "failed", "cancelled", "disputed"]


class FulfillmentTransitionRequest(_Request):
    to_status: FulfillmentStatus
    note: str | None = Field(default=None, max_length=1000)
    secret: str | None = Field(default=None, min_length=1, max_length=200)


class RewardFulfillmentOut(_Out):
    """Never carries the secret (CHAL-015)."""

    id: uuid.UUID
    challenge_reward_id: uuid.UUID
    winner_id: uuid.UUID
    recipient: UserSummary | None
    status: FulfillmentStatus
    issued_at: datetime | None
    delivered_at: datetime | None
    notes: str | None
    updated_at: datetime


class RewardFulfillmentPage(_Out):
    data: list[RewardFulfillmentOut]
    page: PageInfo


class RewardChallenge(_Out):
    id: uuid.UUID
    title: str
    group_id: uuid.UUID


class MyRewardOut(_Out):
    fulfillment_id: uuid.UUID
    challenge: RewardChallenge
    reward: RewardSummary
    status: FulfillmentStatus
    secret: str | None
    issued_at: datetime | None
    delivered_at: datetime | None


class MyRewardPage(_Out):
    data: list[MyRewardOut]
    page: PageInfo


class UserBadgeOut(_Out):
    badge: BadgeSummary
    awarded_at: datetime
    source_type: Literal["challenge", "platform"]
    source_id: uuid.UUID | None


class UserBadgeList(_Out):
    data: list[UserBadgeOut]


class RewardReviewRequest(_Request):
    decision: Literal["approved", "rejected"]
    note: str | None = Field(default=None, max_length=1000)


class ChallengeResults(_Out):
    challenge_id: uuid.UUID
    status: ChallengeStatus
    published: bool
    results_published_at: datetime | None
    participant_count: int
    winners: list[ChallengeWinnerOut]
