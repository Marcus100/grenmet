"""Payments: the day a dashboard refund was made (WiPay, #1671 item 9).

Additive, with a downgrade:

- ``payments.refund.refunded_on`` (nullable date): the day a refund made in the WiPay
  dashboard was made, recorded by staff. A new nullable column is metadata-only on
  PostgreSQL, so there is no table rewrite or long lock.

Downgrade drops the column, so it refuses while any refund carries a date: those dates
are the record of money handed back by hand and must be kept or reconciled first. The
refusal is raised before any DDL runs, so nothing changes.

Revision ID: paymentsrefundon20261201
Revises: bookingexternalinvalid20261201
"""

import sqlalchemy as sa

from alembic import op

revision = "paymentsrefundon20261201"
down_revision = "bookingexternalinvalid20261201"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "refund",
        sa.Column("refunded_on", sa.Date(), nullable=True),
        schema="payments",
    )


def downgrade() -> None:
    # Lock the table before counting, so no dated refund can be written between the count
    # and the drop. A blocked lock fails after 5 s rather than queueing behind traffic.
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute("LOCK TABLE payments.refund IN ACCESS EXCLUSIVE MODE")
    dated = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM payments.refund WHERE refunded_on IS NOT NULL"
            )
        )
        .scalar_one()
    )
    if dated:
        raise RuntimeError(
            f"Downgrade refused: {dated} refund(s) carry a recorded refund date "
            "(payments.refund.refunded_on). Keep the column or reconcile those refunds "
            "first; nothing was changed."
        )
    op.drop_column("refund", "refunded_on", schema="payments")
