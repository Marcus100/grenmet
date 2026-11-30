"""Bookings: rebuild ``ix_booking_org_reference`` when an interrupted build left it invalid.

``bookingshortrefs20261129`` builds the unique index CONCURRENTLY with
``if_not_exists``. If that build is interrupted, Postgres leaves the index marked
invalid (``pg_index.indisvalid`` false), and a retry keeps it because it exists. An
invalid index enforces no uniqueness and serves no searches (issue #2118).

This migration checks the flag. Only when it is false does it rebuild the index with
``REINDEX INDEX CONCURRENTLY``: that builds a fresh index beside the broken one and
swaps it in, so the index is never missing (a drop-then-create would leave a window
with no backstop). A valid index is left alone, so databases that already applied the
short-reference migration are unchanged.

Additive: no table, column or constraint changes. The downgrade does nothing, because
an index that is valid is the correct state for the previous schema too.

Revision ID: bookingrefindexrepair20261129
Revises: eventsorglinks20261130
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingrefindexrepair20261129"
down_revision = "eventsorglinks20261130"
branch_labels = None
depends_on = None

_INVALID_CHECK = sa.text(
    "SELECT i.indisvalid FROM pg_index i "
    "JOIN pg_class c ON c.oid = i.indexrelid "
    "JOIN pg_namespace n ON n.oid = c.relnamespace "
    "WHERE n.nspname = 'bookings' AND c.relname = 'ix_booking_org_reference'"
)


def upgrade() -> None:
    bind = op.get_bind()
    valid = bind.scalar(_INVALID_CHECK)  # migration-safety: no destructive ops
    if valid is False:
        # REINDEX CONCURRENTLY cannot run inside a transaction block.
        with op.get_context().autocommit_block():
            op.execute("REINDEX INDEX CONCURRENTLY bookings.ix_booking_org_reference")


def downgrade() -> None:
    pass
