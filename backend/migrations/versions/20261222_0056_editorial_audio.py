"""Audio tour narration and authoring (GUIDE-005, BL-4.07).

* Media purpose ``editorial_audio``: narration uploaded by content staff with a credit and published
  only once its rights are verified, like editorial images (it may then belong to the platform).
* ``audio_tour_stops.audio_media_id`` becomes nullable: a draft tour can lay out its stops before
  the narration is recorded. Publishing checks that every stop has ready, verified audio.

Revision ID: 0056
Revises: 0055
Create Date: 2026-12-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0056"
down_revision: str | None = "0055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_PURPOSES = (
    "post",
    "avatar",
    "message",
    "group_cover",
    "challenge",
    "editorial",
    "provider",
    "provider_document",
)
_EDITORIAL = "('editorial', 'editorial_audio')"


def _check(name: str, column: str, values: Sequence[str]) -> sa.CheckConstraint:
    allowed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({allowed})", name=op.f(name))


def _replace(name: str, condition: object) -> None:
    op.execute(f"ALTER TABLE media_assets DROP CONSTRAINT {name}")
    op.execute(f"ALTER TABLE media_assets ADD CONSTRAINT {name} CHECK ({condition})")


def upgrade() -> None:
    _replace(
        "ck_media_assets__purpose_enum",
        _check(
            "ck_media_assets__purpose_enum",
            "purpose",
            [
                "post",
                "avatar",
                "message",
                "group_cover",
                "challenge",
                "editorial",
                "editorial_audio",
                "provider",
                "provider_document",
            ],
        ).sqltext,
    )
    _replace("ck_media_assets__owner_required", f"owner_id IS NOT NULL OR purpose IN {_EDITORIAL}")
    _replace(
        "ck_media_assets__editorial_attribution",
        f"purpose NOT IN {_EDITORIAL} OR (attribution_text IS NOT NULL "
        "AND attribution_license IS NOT NULL)",
    )
    _replace(
        "ck_media_assets__rights_editorial_only",
        f"rights_verified_at IS NULL OR purpose IN {_EDITORIAL}",
    )
    op.alter_column("audio_tour_stops", "audio_media_id", existing_type=sa.Uuid(), nullable=True)


def downgrade() -> None:
    op.execute(
        "DELETE FROM audio_tour_stops WHERE audio_media_id IS NULL OR audio_media_id IN "
        "(SELECT id FROM media_assets WHERE purpose = 'editorial_audio')"
    )
    op.alter_column("audio_tour_stops", "audio_media_id", existing_type=sa.Uuid(), nullable=False)
    op.execute("DELETE FROM media_assets WHERE purpose = 'editorial_audio'")
    _replace(
        "ck_media_assets__rights_editorial_only",
        "rights_verified_at IS NULL OR purpose = 'editorial'",
    )
    _replace(
        "ck_media_assets__editorial_attribution",
        "purpose <> 'editorial' OR (attribution_text IS NOT NULL "
        "AND attribution_license IS NOT NULL)",
    )
    _replace("ck_media_assets__owner_required", "owner_id IS NOT NULL OR purpose = 'editorial'")
    allowed = ", ".join(f"'{v}'" for v in _OLD_PURPOSES)
    _replace("ck_media_assets__purpose_enum", f"purpose IN ({allowed})")
