"""Five kinds of group challenge (CHAL-017): riddle, trivia, quiz, photo and scavenger hunt.

* ``group_challenges.kind`` accepts the new kinds.
* ``group_challenges.content``: what a kind shows members besides the description: the questions
  and their options (trivia, quiz, without the correct ones, which stay in
  ``challenge_answers``), the items to find (scavenger hunt) and a quiz's pass mark.
* ``challenge_submissions.media_asset_ids``: the photos an entry is made of (photo challenge:
  one; scavenger hunt: one per item, in the items' order).
* ``challenge_submissions.score``: how many quiz questions an entry got right.

Revision ID: 0060
Revises: 0059
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0060"
down_revision: str | None = "0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _check(name: str, column: str, values: Sequence[str]) -> str:
    """The condition of the enum constraint ``name`` (its name is final: ``op.f``)."""
    del name
    return "{} IN ({})".format(column, ", ".join(f"'{v}'" for v in values))


def upgrade() -> None:
    op.drop_constraint(op.f("ck_group_challenges__kind_enum"), "group_challenges", type_="check")
    op.create_check_constraint(
        op.f("ck_group_challenges__kind_enum"),
        "group_challenges",
        _check(
            "ck_group_challenges__kind_enum",
            "kind",
            ["riddle", "trivia", "quiz", "photo", "scavenger_hunt"],
        ),
    )
    op.add_column("group_challenges", sa.Column("content", postgresql.JSONB(), nullable=True))
    op.add_column(
        "challenge_submissions",
        sa.Column("media_asset_ids", postgresql.ARRAY(sa.Uuid()), nullable=True),
    )
    op.add_column("challenge_submissions", sa.Column("score", sa.SmallInteger(), nullable=True))


def downgrade() -> None:
    op.drop_column("challenge_submissions", "score")
    op.drop_column("challenge_submissions", "media_asset_ids")
    op.drop_column("group_challenges", "content")
    op.execute("DELETE FROM group_challenges WHERE kind <> 'riddle'")
    op.drop_constraint(op.f("ck_group_challenges__kind_enum"), "group_challenges", type_="check")
    op.create_check_constraint(
        op.f("ck_group_challenges__kind_enum"), "group_challenges", "kind IN ('riddle')"
    )
