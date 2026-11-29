"""Bookings: the business's private notes about a customer (issue #2054).

Additive: two nullable columns on ``bookings.customer``.

- ``staff_notes`` (text, nullable): what staff keep about the person (colour formula,
  allergies, preferences). Staff only; a contact erasure clears it.
- ``staff_notes_updated_at`` (timestamp, nullable): when the notes last changed.

No default and no rewrite. The downgrade drops the two columns and nothing else.

Revision ID: bookingcustomernotes20261128
Revises: bookingpricevaries20261128
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingcustomernotes20261128"
down_revision = "bookingpricevaries20261128"
branch_labels = None
depends_on = None

_SCHEMA = "bookings"


def upgrade() -> None:
    op.add_column(
        "customer", sa.Column("staff_notes", sa.Text(), nullable=True), schema=_SCHEMA
    )
    op.add_column(
        "customer",
        sa.Column("staff_notes_updated_at", sa.DateTime(), nullable=True),
        schema=_SCHEMA,
    )


def downgrade() -> None:
    op.drop_column("customer", "staff_notes_updated_at", schema=_SCHEMA)
    op.drop_column("customer", "staff_notes", schema=_SCHEMA)
