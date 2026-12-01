"""Payments: remember that a refund request omitted its amount (#2207).

Additive, with a downgrade:

- ``payments.refund.requested_full_balance`` (NOT NULL, server default false): true when
  the request that made the refund gave no amount, so it meant the whole refundable
  balance at that moment. A replay under the same key then keeps the amount that was
  resolved, instead of recomputing the balance. Existing rows stay false (they are
  treated as an explicit amount, as before). A constant default is a metadata-only
  change on PostgreSQL.

Downgrade drops the column.

Revision ID: paymentsrefundfull20261201
Revises: bookingexternalinvalid20261201 (the head of dev when this was written)
"""

import sqlalchemy as sa

from alembic import op

revision = "paymentsrefundfull20261201"
down_revision = "bookingexternalinvalid20261201"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "refund",
        sa.Column(
            "requested_full_balance",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        schema="payments",
    )


def downgrade() -> None:
    op.drop_column("refund", "requested_full_balance", schema="payments")
