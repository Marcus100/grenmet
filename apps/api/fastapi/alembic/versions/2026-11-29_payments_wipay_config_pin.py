"""Payments: pin each WiPay payment to the merchant settings it was made under (#2124).

Additive, with a downgrade:

- ``payments.merchant_account.config_version`` (NOT NULL, server default 1): bumped by a
  change of environment or credentials. A new column with a constant default is a
  metadata-only change on PostgreSQL, so no table scan or long lock.
- ``payments.intent.merchant_config_version`` (nullable): the version a WiPay checkout
  was created under. Existing rows stay NULL. A NULL intent is never verified (the
  callback and the return are refused), because its settings cannot be proved. WiPay is
  not live, so only test-mode intents are affected.

Downgrade drops both columns.

Revision ID: paymentswipaypin20261129
Revises: paymentswipay20261121
"""

import sqlalchemy as sa

from alembic import op

revision = "paymentswipaypin20261129"
down_revision = "paymentswipay20261121"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "merchant_account",
        sa.Column(
            "config_version", sa.Integer(), nullable=False, server_default=sa.text("1")
        ),
        schema="payments",
    )
    op.add_column(
        "intent",
        sa.Column("merchant_config_version", sa.Integer(), nullable=True),
        schema="payments",
    )


def downgrade() -> None:
    op.drop_column("intent", "merchant_config_version", schema="payments")
    op.drop_column("merchant_account", "config_version", schema="payments")
