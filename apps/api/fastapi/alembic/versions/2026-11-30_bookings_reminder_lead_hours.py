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
EXCLUSIVE lock of the ALTER TABLE. The validation has its own 5 s lock timeout. The
downgrade drops this column and its check only.

Revision ID: bookingreminderlead20261130
Revises: bookingrefindexrepair20261129
"""

import sqlalchemy as sa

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
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.add_column(
        "profile",
        sa.Column(
            "reminder_lead_hours",
            sa.Integer(),
            nullable=False,
            server_default="24",
        ),
        schema="bookings",
    )
    op.execute(
        f"ALTER TABLE bookings.profile ADD CONSTRAINT {CHECK} "
        f"CHECK ({CONDITION}) NOT VALID"
    )
    # Commits the ALTER TABLE above first: the scan must not run under its lock.
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '5s'")
        try:
            op.execute(f"ALTER TABLE bookings.profile VALIDATE CONSTRAINT {CHECK}")
        finally:
            op.execute("RESET lock_timeout")


def downgrade() -> None:
    op.execute(f"ALTER TABLE bookings.profile DROP CONSTRAINT IF EXISTS {CHECK}")
    op.drop_column("profile", "reminder_lead_hours", schema="bookings")
