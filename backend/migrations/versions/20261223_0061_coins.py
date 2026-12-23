"""Coins, the in-app currency (ADR-0042).

* ``coin_wallets``: each person's balance (created on first use).
* ``coin_ledger``: the append-only history behind every balance; one credit per purchase, payout
  or reward reference.
* ``coin_holds``: game prizes set aside at publish until the results (or a cancellation).
* ``coin_prices``: staff overrides of what groups, seats, rewards and prizes cost.
* ``products.coins`` and the ``consumable`` kind: coin packs sold through the stores and Stripe;
  ``purchases.kind`` accepts ``consumable``.
* ``travel_groups.capacity_limit``: seats a group may have (50, more once bought); capacity may go
  up to 500.
* ``group_challenges.coin_prize``: coins shared by a game's winners.
* Notification type ``coins_received``.

Revision ID: 0061
Revises: 0060
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0061"
down_revision: str | None = "0060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NOTIFICATION_TYPES = (
    "connection_request",
    "connection_accepted",
    "new_message",
    "group_invitation",
    "group_announcement",
    "challenge_started",
    "challenge_result",
    "post_reaction",
    "post_comment",
    "new_follower",
    "follow_request",
    "moderation_notice",
    "subscription_notice",
    "ai_generation_ready",
    "data_export_ready",
    "provider_invitation",
    "provider_application",
    "provider_inquiry",
    "provider_inquiry_update",
    "provider_review",
    "voice_room_started",
    "group_join_request",
)
_PRODUCT_KINDS = ("auto_renewable", "non_renewing", "non_consumable")
_PURCHASE_KINDS = ("non_consumable", "non_renewing", "subscription_purchase", "renewal")


def _in(column: str, values: Sequence[str]) -> str:
    return "{} IN ({})".format(column, ", ".join(f"'{v}'" for v in values))


def _check(name: str, column: str, values: Sequence[str]) -> sa.CheckConstraint:
    """``op.f``: ``name`` is final, so the naming convention does not prefix it again."""
    return sa.CheckConstraint(_in(column, values), name=op.f(name))


def _replace(table: str, name: str, check: sa.CheckConstraint) -> None:
    _replace_check(table, name, str(check.sqltext))


def _replace_check(table: str, name: str, condition: str) -> None:
    op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {name}")
    op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({condition})")


def upgrade() -> None:
    op.create_table(
        "coin_wallets",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("balance", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_coin_wallets__user_id__users",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name="pk_coin_wallets"),
    )
    op.create_table(
        "coin_ledger",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("coins", sa.BigInteger(), nullable=False),
        sa.Column("balance_after", sa.BigInteger(), nullable=False),
        sa.Column("reference", sa.Text(), nullable=True),
        sa.Column("group_id", sa.Uuid(), nullable=True),
        sa.Column("counterparty_id", sa.Uuid(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        _check(
            "ck_coin_ledger__kind_enum",
            "kind",
            [
                "purchase",
                "purchase_reversal",
                "reward_sent",
                "reward_received",
                "prize_hold",
                "prize_payout",
                "prize_refund",
                "group_create",
                "group_capacity",
                "staff_adjustment",
            ],
        ),
        sa.CheckConstraint("coins <> 0", name=op.f("ck_coin_ledger__nonzero")),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name="fk_coin_ledger__user_id__users", ondelete="SET NULL"
        ),
        sa.ForeignKeyConstraint(
            ["group_id"],
            ["travel_groups.id"],
            name="fk_coin_ledger__group_id__travel_groups",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["counterparty_id"],
            ["users.id"],
            name="fk_coin_ledger__counterparty_id__users",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_coin_ledger"),
    )
    op.create_index("ix_coin_ledger__user_created", "coin_ledger", ["user_id", "created_at"])
    op.create_index(
        "uq_coin_ledger__reference",
        "coin_ledger",
        ["user_id", "kind", "reference"],
        unique=True,
        postgresql_where=sa.text("reference IS NOT NULL"),
    )
    op.create_table(
        "coin_holds",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("challenge_id", sa.Uuid(), nullable=True),
        sa.Column("group_id", sa.Uuid(), nullable=True),
        sa.Column("funder_id", sa.Uuid(), nullable=True),
        sa.Column("coins", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.Text(), server_default=sa.text("'held'"), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("settled_at", sa.DateTime(timezone=True), nullable=True),
        _check("ck_coin_holds__status_enum", "status", ["held", "paid", "refunded"]),
        sa.CheckConstraint("coins > 0", name=op.f("ck_coin_holds__positive")),
        sa.ForeignKeyConstraint(
            ["challenge_id"],
            ["group_challenges.id"],
            name="fk_coin_holds__challenge_id__group_challenges",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["group_id"],
            ["travel_groups.id"],
            name="fk_coin_holds__group_id__travel_groups",
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["funder_id"], ["users.id"], name="fk_coin_holds__funder_id__users", ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id", name="pk_coin_holds"),
        sa.UniqueConstraint("challenge_id", name="uq_coin_holds__challenge_id"),
    )
    op.create_index(
        "ix_coin_holds__held", "coin_holds", ["status"], postgresql_where=sa.text("status = 'held'")
    )
    op.create_table(
        "coin_prices",
        sa.Column("id", sa.SmallInteger(), nullable=False),
        *(
            sa.Column(name, sa.Integer(), nullable=False)
            for name in (
                "group_create",
                "extra_group",
                "max_owned_groups",
                "capacity_step",
                "capacity_step_coins",
                "max_capacity",
                "reward_max",
                "reward_daily_max",
                "prize_min",
                "prize_max",
            )
        ),
        sa.Column("version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("updated_by", sa.Uuid(), nullable=True),
        sa.CheckConstraint("id = 1", name=op.f("ck_coin_prices__singleton")),
        sa.PrimaryKeyConstraint("id", name="pk_coin_prices"),
    )

    op.add_column("products", sa.Column("coins", sa.Integer(), nullable=True))
    _replace(
        "products",
        "ck_products__kind_enum",
        _check(
            "ck_products__kind_enum",
            "kind",
            ["auto_renewable", "non_renewing", "non_consumable", "consumable"],
        ),
    )
    op.create_check_constraint(
        op.f("ck_products__coins_for_packs"),
        "products",
        "(kind = 'consumable') = (coins IS NOT NULL)",
    )
    op.create_check_constraint(
        op.f("ck_products__coins_positive"), "products", "coins IS NULL OR coins > 0"
    )
    _replace(
        "purchases",
        "ck_purchases__kind_enum",
        _check(
            "ck_purchases__kind_enum",
            "kind",
            ["non_consumable", "non_renewing", "subscription_purchase", "renewal", "consumable"],
        ),
    )

    op.add_column(
        "travel_groups",
        sa.Column("capacity_limit", sa.Integer(), server_default=sa.text("50"), nullable=False),
    )
    _replace_check(
        "travel_groups", "ck_travel_groups__capacity_range", "member_capacity BETWEEN 2 AND 500"
    )
    op.create_check_constraint(
        op.f("ck_travel_groups__capacity_within_limit"),
        "travel_groups",
        "member_capacity <= capacity_limit",
    )

    op.add_column("group_challenges", sa.Column("coin_prize", sa.Integer(), nullable=True))
    op.create_check_constraint(
        op.f("ck_group_challenges__coin_prize_positive"),
        "group_challenges",
        "coin_prize IS NULL OR coin_prize > 0",
    )

    _replace(
        "notifications",
        "ck_notifications__type_enum",
        _check(
            "ck_notifications__type_enum",
            "type",
            [
                "connection_request",
                "connection_accepted",
                "new_message",
                "group_invitation",
                "group_announcement",
                "challenge_started",
                "challenge_result",
                "post_reaction",
                "post_comment",
                "new_follower",
                "follow_request",
                "moderation_notice",
                "subscription_notice",
                "ai_generation_ready",
                "data_export_ready",
                "provider_invitation",
                "provider_application",
                "provider_inquiry",
                "provider_inquiry_update",
                "provider_review",
                "voice_room_started",
                "group_join_request",
                "coins_received",
            ],
        ),
    )


def downgrade() -> None:
    op.execute("DELETE FROM notifications WHERE type = 'coins_received'")
    _replace_check("notifications", "ck_notifications__type_enum", _in("type", _NOTIFICATION_TYPES))

    op.drop_constraint(
        op.f("ck_group_challenges__coin_prize_positive"), "group_challenges", type_="check"
    )
    op.drop_column("group_challenges", "coin_prize")

    op.execute("UPDATE travel_groups SET member_capacity = 50 WHERE member_capacity > 50")
    op.drop_constraint(
        op.f("ck_travel_groups__capacity_within_limit"), "travel_groups", type_="check"
    )
    _replace_check(
        "travel_groups", "ck_travel_groups__capacity_range", "member_capacity BETWEEN 2 AND 50"
    )
    op.drop_column("travel_groups", "capacity_limit")

    op.execute("DELETE FROM purchases WHERE kind = 'consumable'")
    _replace_check("purchases", "ck_purchases__kind_enum", _in("kind", _PURCHASE_KINDS))
    op.execute(
        "DELETE FROM billing_transactions WHERE product_id IN "
        "(SELECT id FROM products WHERE kind = 'consumable')"
    )
    op.execute(
        "DELETE FROM billing_checkout_sessions WHERE product_id IN "
        "(SELECT id FROM products WHERE kind = 'consumable')"
    )
    op.execute("DELETE FROM products WHERE kind = 'consumable'")
    op.drop_constraint(op.f("ck_products__coins_positive"), "products", type_="check")
    op.drop_constraint(op.f("ck_products__coins_for_packs"), "products", type_="check")
    _replace_check("products", "ck_products__kind_enum", _in("kind", _PRODUCT_KINDS))
    op.drop_column("products", "coins")

    op.drop_table("coin_prices")
    op.drop_index("ix_coin_holds__held", "coin_holds")
    op.drop_table("coin_holds")
    op.drop_index("uq_coin_ledger__reference", "coin_ledger")
    op.drop_index("ix_coin_ledger__user_created", "coin_ledger")
    op.drop_table("coin_ledger")
    op.drop_table("coin_wallets")
