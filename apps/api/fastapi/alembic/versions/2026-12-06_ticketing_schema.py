"""Create the ticketing schema (issue #2851, expand step E1).

Additive only: an empty schema. The ticket tables stay in ``printix`` until the
schema move (slice 6). Downgrade drops the empty schema.

Revision ID: ticketingschema20261206
Revises: redactusernames20261206
"""

from alembic import op

revision = "ticketingschema20261206"
down_revision = "redactusernames20261206"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE SCHEMA IF NOT EXISTS ticketing")


def downgrade() -> None:
    op.execute("DROP SCHEMA IF EXISTS ticketing")
