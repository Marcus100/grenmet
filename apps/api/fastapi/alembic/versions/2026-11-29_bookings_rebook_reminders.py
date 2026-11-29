"""Bookings: reminders to book again, asked for at booking (issue #2054).

Additive: one column on ``bookings.service``, one on ``bookings.booking`` and one
partial index.

- ``service.rebook_after_days`` (nullable integer, 1 to 365): the business offers
  customers one email reminder to book again this many days after the visit.
  Null (every existing row) means no offer.
- ``booking.rebook_reminder`` (not null, default false): the customer ticked the
  box when booking. Existing rows become false: nobody asked.
- ``ix_booking_rebook_due`` on ``booking(ends_at) WHERE rebook_reminder``: the
  hourly job reads only the bookings that asked. Built concurrently, so booking
  writes are never blocked while it builds.

The downgrade drops the index and the two columns and nothing else.

Revision ID: bookingrebook20261129
Revises: schemarelease20261128
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingrebook20261129"
down_revision = "schemarelease20261128"
branch_labels = None
depends_on = None

_SCHEMA = "bookings"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.add_column(
        "service",
        sa.Column("rebook_after_days", sa.Integer(), nullable=True),
        schema=_SCHEMA,
    )
    op.create_check_constraint(
        op.f("service_rebook_after_days_check"),
        "service",
        "rebook_after_days IS NULL OR rebook_after_days BETWEEN 1 AND 365",
        schema=_SCHEMA,
    )
    op.add_column(
        "booking",
        sa.Column(
            "rebook_reminder",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        schema=_SCHEMA,
    )
    # Built concurrently: bookings are written on every booking and status change.
    with op.get_context().autocommit_block():
        op.create_index(
            "ix_booking_rebook_due",
            "booking",
            ["ends_at"],
            schema=_SCHEMA,
            postgresql_where=sa.text("rebook_reminder"),
            postgresql_concurrently=True,
        )


def downgrade() -> None:
    op.drop_index("ix_booking_rebook_due", table_name="booking", schema=_SCHEMA)
    op.drop_column("booking", "rebook_reminder", schema=_SCHEMA)
    op.drop_constraint(
        op.f("service_rebook_after_days_check"),
        "service",
        schema=_SCHEMA,
        type_="check",
    )
    op.drop_column("service", "rebook_after_days", schema=_SCHEMA)
