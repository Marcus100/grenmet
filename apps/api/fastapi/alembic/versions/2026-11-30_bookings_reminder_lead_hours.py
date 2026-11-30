"""Per-business appointment reminder lead time (issue #1377).

Additive, one profile column, no backfill beyond the server default, so the previous
release (which does not know it) still inserts and updates profiles:

- ``bookings.profile.reminder_lead_hours``: how many hours before the appointment the
  reminder email goes out. One of 2, 12, 24 or 48; 24 by default, today's fixed
  behaviour, so every existing business keeps it. Not null.

The check is added NOT VALID and validated in a separate statement, with a short lock
timeout so the upgrade fails fast instead of queueing behind traffic. The downgrade
drops this column and its check only.

Revision ID: bookingreminderlead20261130
Revises: eventsorglinks20261130
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingreminderlead20261130"
down_revision = "eventsorglinks20261130"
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
    op.execute(f"ALTER TABLE bookings.profile VALIDATE CONSTRAINT {CHECK}")


def downgrade() -> None:
    op.execute(f"ALTER TABLE bookings.profile DROP CONSTRAINT IF EXISTS {CHECK}")
    op.drop_column("profile", "reminder_lead_hours", schema="bookings")
