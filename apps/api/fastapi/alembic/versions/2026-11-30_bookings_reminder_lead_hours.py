"""Per-business appointment reminder lead time (issue #1377).

Additive, one profile column, no backfill beyond the server default, so the previous
release (which does not know it) still inserts and updates profiles:

- ``bookings.profile.reminder_lead_hours``: how many hours before the appointment the
  reminder email goes out. One of 2, 12, 24 or 48; 24 by default, today's fixed
  behaviour, so every existing business keeps it. Not null.

The column and the NOT VALID check are added in one short transaction under a 5 s lock
timeout, so the upgrade fails fast instead of queueing behind traffic. That transaction
commits before the check is validated (``autocommit_block``), so the validation scan
holds only SHARE UPDATE EXCLUSIVE (reads and writes continue), never the ACCESS
EXCLUSIVE lock of the ALTER TABLE. The validation has its own 5 s lock timeout. Every
step skips what already exists, so a deploy that failed on the validation can simply
run again. The downgrade drops this column and its check only.

Revision ID: bookingreminderlead20261130
Revises: bookingrefindexrepair20261129
"""

from alembic import op

revision = "bookingreminderlead20261130"
down_revision = "bookingrefindexrepair20261129"
branch_labels = None
depends_on = None

#: Final name: the model's short name plus the metadata convention's table prefix
#: and ``_check`` suffix.
CHECK = "profile_reminder_lead_hours_check"
CONDITION = "reminder_lead_hours IN (2, 12, 24, 48)"


def upgrade() -> None:
    # Re-runnable: if VALIDATE below fails (its lock timeout), the column and the
    # NOT VALID check are already committed but the revision is not stamped, so
    # the next deploy runs this again. Each step therefore skips what exists.
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        "ALTER TABLE bookings.profile ADD COLUMN IF NOT EXISTS "
        "reminder_lead_hours integer NOT NULL DEFAULT 24"
    )
    # Literal SQL (CHECK and CONDITION spelled out): no string building.
    op.execute(
        """
        DO $do$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'profile_reminder_lead_hours_check'
                  AND conrelid = 'bookings.profile'::regclass
            ) THEN
                ALTER TABLE bookings.profile
                    ADD CONSTRAINT profile_reminder_lead_hours_check
                    CHECK (reminder_lead_hours IN (2, 12, 24, 48)) NOT VALID;
            END IF;
        END
        $do$
        """
    )
    # Commits the ALTER TABLE above first: the scan must not run under its lock.
    # VALIDATE on an already valid constraint is a no-op.
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '5s'")
        try:
            op.execute(f"ALTER TABLE bookings.profile VALIDATE CONSTRAINT {CHECK}")
        finally:
            op.execute("RESET lock_timeout")


def downgrade() -> None:
    op.execute(f"ALTER TABLE bookings.profile DROP CONSTRAINT IF EXISTS {CHECK}")
    op.drop_column("profile", "reminder_lead_hours", schema="bookings")
