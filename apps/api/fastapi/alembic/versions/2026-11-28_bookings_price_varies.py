"""Bookings: "From" prices for services whose price can be higher (issue #2054).

Additive: one boolean column on ``bookings.service`` and one on ``bookings.booking``.

- ``service.price_varies`` (not null, default false): the price is a starting price,
  shown as "From EC$150". Display only; deposits keep using ``price_minor``.
- ``booking.price_varies`` (not null, default false): copied from the service when
  the booking is made, so a later edit to the service never changes what a booking
  says.

Existing rows become false, which is what they meant. The downgrade drops the two
columns and nothing else.

Revision ID: bookingpricevaries20261128
Revises: bookingeventreason20261127
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingpricevaries20261128"
down_revision = "bookingeventreason20261127"
branch_labels = None
depends_on = None

_SCHEMA = "bookings"
_TABLES = ("service", "booking")


def upgrade() -> None:
    for table in _TABLES:
        op.add_column(
            table,
            sa.Column(
                "price_varies",
                sa.Boolean(),
                nullable=False,
                server_default=sa.false(),
            ),
            schema=_SCHEMA,
        )


def downgrade() -> None:
    for table in reversed(_TABLES):
        op.drop_column(table, "price_varies", schema=_SCHEMA)
