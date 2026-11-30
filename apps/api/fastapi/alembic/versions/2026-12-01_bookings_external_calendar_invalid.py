"""Bookings: count the unusable events of each external ICS calendar (issue #1977).

Adds ``bookings.external_calendar_feed.invalid_events``: the number of events in the
last successful read that were skipped, so Studio can say so. Additive: one integer
column with a server default of 0, so existing rows read as zero and no row is
rewritten.

The column and the NOT VALID check are added in one short transaction under a 5 s lock
timeout, so the upgrade fails fast instead of queueing behind traffic. That transaction
commits before the check is validated (``autocommit_block``), so the validation scan
holds only SHARE UPDATE EXCLUSIVE (reads and writes continue). The validation has its
own 5 s lock timeout. Every step skips what already exists, so a deploy that failed on
the validation can simply run again. The downgrade drops this column and its check only.

Revision ID: bookingexternalinvalid20261201
Revises: bookingwaitlist20261130
"""

from alembic import op

revision = "bookingexternalinvalid20261201"
down_revision = "bookingwaitlist20261130"
branch_labels = None
depends_on = None

#: Final name: the table name, the column, and the metadata convention's ``_check``
#: suffix (see ``src/orm.py``).
CHECK = "external_calendar_feed_invalid_events_check"


def upgrade() -> None:
    # Fail fast rather than queue behind live traffic on the table lock.
    op.execute("SET LOCAL lock_timeout = '5s'")
    # Re-runnable: if VALIDATE below fails (its lock timeout), the column and the
    # NOT VALID check are already committed but the revision is not stamped, so the
    # next deploy runs this again. Each step therefore skips what exists.
    op.execute(
        "ALTER TABLE bookings.external_calendar_feed ADD COLUMN IF NOT EXISTS "
        "invalid_events integer NOT NULL DEFAULT 0"
    )
    # Literal SQL (the check spelled out): no string building.
    op.execute(
        """
        DO $do$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'external_calendar_feed_invalid_events_check'
                  AND conrelid = 'bookings.external_calendar_feed'::regclass
            ) THEN
                ALTER TABLE bookings.external_calendar_feed
                    ADD CONSTRAINT external_calendar_feed_invalid_events_check
                    CHECK (invalid_events >= 0) NOT VALID;
            END IF;
        END
        $do$
        """
    )
    # Commits the ALTER TABLE above first: the scan must not run under its lock.
    # VALIDATE on an already valid constraint is a no-op.
    migration = op.get_context()
    if migration.as_sql:
        # --sql only emits the statements: there is no connection for an autocommit
        # block, so the validation is emitted in place.
        op.execute(
            f"ALTER TABLE bookings.external_calendar_feed VALIDATE CONSTRAINT {CHECK}"
        )
        return
    with migration.autocommit_block():
        op.execute("SET lock_timeout = '5s'")
        try:
            op.execute(
                f"ALTER TABLE bookings.external_calendar_feed VALIDATE CONSTRAINT {CHECK}"
            )
        finally:
            op.execute("RESET lock_timeout")


def downgrade() -> None:
    op.execute(
        f"ALTER TABLE bookings.external_calendar_feed DROP CONSTRAINT IF EXISTS {CHECK}"
    )
    op.drop_column("external_calendar_feed", "invalid_events", schema="bookings")
