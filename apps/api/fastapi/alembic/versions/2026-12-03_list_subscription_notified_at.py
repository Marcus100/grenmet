"""Record when a notify-me row was sent its "now open" mail (#2495, expand only).

Adds ``list_subscription.notified_at`` and ``list_subscription.set_aside``, both
nullable with no default and no backfill. ``set_aside`` records a row the run left
unmailed because its address was suppressed or its mail was already queued.
The "now open" sender (``src/subscriptions/app_open.py``) sets it on each confirmed
row in the same transaction that queues that row's mail, and only rows where it is
NULL are claimed, so a second run cannot mail the same address again.

Existing rows stay NULL. The column is metadata only: no data is read or removed,
and an older API that ignores it keeps working, so this is safe to deploy alone.

The downgrade drops the column; the sent marks are lost with it, so a run after a
downgrade and re-upgrade could mail again. Do not downgrade past a launch.

Revision ID: appopennotified20261203
Revises: babydollsiteurl20261203
"""

import sqlalchemy as sa

from alembic import op

revision = "appopennotified20261203"
down_revision = "babydollsiteurl20261203"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.add_column(
        "list_subscription",
        sa.Column("notified_at", sa.DateTime(), nullable=True),
    )
    op.add_column(
        "list_subscription",
        sa.Column("set_aside", sa.String(20), nullable=True),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.drop_column("list_subscription", "set_aside")
    op.drop_column("list_subscription", "notified_at")
