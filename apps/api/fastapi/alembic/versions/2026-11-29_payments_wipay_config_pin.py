"""Payments: pin each WiPay payment to the merchant settings it was made under (#2124).

Additive, with a downgrade:

- ``payments.merchant_account.config_version`` (NOT NULL, server default 1): bumped by a
  change of environment or credentials. A new column with a constant default is a
  metadata-only change on PostgreSQL, so no table scan or long lock.
- ``payments.intent.merchant_config_version`` (nullable): the version a WiPay checkout
  was created under. Existing rows stay NULL. A NULL intent is never verified (the
  callback and the return are refused), because its settings cannot be proved. WiPay is
  not live, so only test-mode intents are affected.

Downgrade refuses while WiPay payments or merchant accounts exist (it would drop the
pins that prove their settings), then drops both columns.

Revision ID: paymentswipaypin20261129
Revises: paymentswipay20261121
"""

import sqlalchemy as sa

from alembic import op

revision = "paymentswipaypin20261129"
down_revision = "paymentswipay20261121"
branch_labels = None
depends_on = None


def _refuse_while_wipay_data_exists() -> None:
    """Refuse a rollback that would drop or narrow WiPay data (#1671 item 4).

    Rollback keeps recorded work (docs/releases/v1.16.0.md): a downgrade never deletes a
    payment, a ledger entry, a merchant account or a booking's payment link. The counts
    are read before any DDL, so a refusal changes nothing and names what it found."""
    bind = op.get_bind()
    found = {
        "WiPay payments": bind.execute(
            sa.text("SELECT count(*) FROM payments.intent WHERE provider = 'wipay'")
        ).scalar_one(),
        "WiPay ledger entries": bind.execute(
            sa.text(
                "SELECT count(*) FROM payments.ledger_entry WHERE provider = 'wipay'"
            )
        ).scalar_one(),
        "WiPay merchant accounts": bind.execute(
            sa.text("SELECT count(*) FROM payments.merchant_account")
        ).scalar_one(),
        "booking payment links": bind.execute(
            sa.text(
                "SELECT count(*) FROM bookings.profile WHERE deposit_payment_link IS NOT NULL"
            )
        ).scalar_one(),
    }
    present = [f"{label} {count}" for label, count in found.items() if count]
    if present:
        raise RuntimeError(
            "Downgrade refused, nothing was changed. Found: "
            + "; ".join(present)
            + ". Reconcile or archive this data before rolling back the WiPay migrations."
        )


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
    _refuse_while_wipay_data_exists()
    op.drop_column("intent", "merchant_config_version", schema="payments")
    op.drop_column("merchant_account", "config_version", schema="payments")
