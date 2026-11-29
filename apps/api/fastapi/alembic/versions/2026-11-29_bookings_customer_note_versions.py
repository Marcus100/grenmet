"""Bookings: the history of a customer's private notes (issue #2054).

Additive: one new table, ``bookings.customer_note_version``. Each row is one saved
version of a customer's notes (null when cleared), with how it came about (``edit``
or ``merge``), who saved it and when. Rows go with their customer (ON DELETE CASCADE);
the saver becomes null when that account is deleted (ON DELETE SET NULL).

Existing notes get no backfilled version: they are only hours old and have no record
of who wrote them. The downgrade drops the table and nothing else.

Revision ID: bookingnoteversions20261129
Revises: bookingcustomernotes20261128
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingnoteversions20261129"
down_revision = "bookingcustomernotes20261128"
branch_labels = None
depends_on = None

_SCHEMA = "bookings"


def upgrade() -> None:
    op.create_table(
        "customer_note_version",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "organisation_id",
            sa.String(length=100),
            sa.ForeignKey("org.organisation.id"),
            nullable=False,
        ),
        sa.Column(
            "customer_id",
            sa.Uuid(),
            sa.ForeignKey("bookings.customer.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("staff_notes", sa.Text(), nullable=True),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column(
            "changed_by_user_id",
            sa.Uuid(),
            sa.ForeignKey("user.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("changed_at", sa.DateTime(), nullable=False),
        schema=_SCHEMA,
    )
    op.create_index(
        "customer_note_version_customer_idx",
        "customer_note_version",
        ["customer_id", "changed_at"],
        schema=_SCHEMA,
    )


def downgrade() -> None:
    op.drop_index(
        "customer_note_version_customer_idx",
        table_name="customer_note_version",
        schema=_SCHEMA,
    )
    op.drop_table("customer_note_version", schema=_SCHEMA)
