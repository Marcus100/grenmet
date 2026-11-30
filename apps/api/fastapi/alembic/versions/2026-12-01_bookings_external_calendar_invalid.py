"""Bookings: count the unusable events of each external ICS calendar (issue #1977).

Adds ``bookings.external_calendar_feed.invalid_events``: the number of events in the
last successful read that were skipped, so Studio can say so. Additive: one integer
column with a server default of 0, so existing rows read as zero and no row is
rewritten. The check constraint is added with the column (the table is small and the
column is new, so no validation scan is needed). Re-runnable: the column is added only
when it is missing. The downgrade drops only this column.

Revision ID: bookingexternalinvalid20261201
Revises: bookingwaitlist20261130
"""

import sqlalchemy as sa

from alembic import context, op

revision = "bookingexternalinvalid20261201"
down_revision = "bookingwaitlist20261130"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Fail fast rather than queue behind live traffic on the table lock.
    op.execute("SET LOCAL lock_timeout = '5s'")
    if context.is_offline_mode():
        missing = True
    else:
        inspector = sa.inspect(op.get_bind())
        columns = {
            column["name"]
            for column in inspector.get_columns(
                "external_calendar_feed", schema="bookings"
            )
        }
        missing = "invalid_events" not in columns
    if missing:
        op.add_column(
            "external_calendar_feed",
            sa.Column(
                "invalid_events",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            ),
            schema="bookings",
        )
        op.create_check_constraint(
            "external_calendar_feed_invalid_events_check",
            "external_calendar_feed",
            "invalid_events >= 0",
            schema="bookings",
        )


def downgrade() -> None:
    op.drop_constraint(
        "external_calendar_feed_invalid_events_check",
        "external_calendar_feed",
        schema="bookings",
        type_="check",
    )
    op.drop_column("external_calendar_feed", "invalid_events", schema="bookings")
