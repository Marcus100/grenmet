"""A deleted account's username stays unavailable for 90 days (#2685).

Additive: one new table, ``deleted_username_hold``. It holds a keyed hash of the
lower-cased name and an expiry with week granularity (a Monday, 00:00 UTC): no user
id, no name, no creation time. The expiry shows the seven-day window of the deletion.

Revision ID: deletednamehold20261205
Revises: usernamechoice20261204
"""

import sqlalchemy as sa

from alembic import op

revision = "deletednamehold20261205"
down_revision = "usernamechoice20261204"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "deleted_username_hold",
        sa.Column("name_hash", sa.String(length=64), nullable=False),
        sa.Column("held_until", sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint("name_hash"),
    )


def downgrade() -> None:
    op.drop_table("deleted_username_hold")
