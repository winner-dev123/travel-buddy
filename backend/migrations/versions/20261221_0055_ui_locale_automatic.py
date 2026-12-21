"""App language follows the phone until the person picks one: ``ui_locale_automatic``.

Accounts are created with the device's language (negotiated at sign-up). While this flag is true
the apps keep following the device and update ``ui_locale`` when it changes; choosing a language
turns it off. Existing accounts start as automatic: until now no screen told a chosen language
apart from the one filled in at sign-up.

Revision ID: 0055
Revises: 0054
Create Date: 2026-12-21
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0055"
down_revision: str | None = "0054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "user_preferences",
        sa.Column(
            "ui_locale_automatic", sa.Boolean(), server_default=sa.text("true"), nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_column("user_preferences", "ui_locale_automatic")
