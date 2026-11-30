"""Per-provider price and length for a service (#2054, gap 6).

Additive, two nullable columns on ``bookings.provider_service``, so the previous
release (which does not know them) keeps working. Null means "the service's own
value", so every existing link is unchanged and nothing is backfilled:

- ``price_minor``: this provider's price in minor units (>= 0).
- ``duration_minutes``: this provider's length in minutes, 5 to 720 (the service's own
  bounds).

Each CHECK is added NOT VALID in the same short transaction under a 5 s lock timeout,
then validated after that transaction commits (``autocommit_block``), so the scan
holds only SHARE UPDATE EXCLUSIVE, never the ACCESS EXCLUSIVE lock of the ALTER TABLE.
Every step skips what already exists, so a deploy that failed on the validation can
simply run again. The downgrade drops these columns and checks only.

Revision ID: bookingproviderprice20261130
Revises: bookingmanagesecret20261130
"""

from alembic import op

revision = "bookingproviderprice20261130"
down_revision = "bookingmanagesecret20261130"
branch_labels = None
depends_on = None

PRICE_CHECK = "provider_service_price_check"
DURATION_CHECK = "provider_service_duration_check"


def upgrade() -> None:
    # Re-runnable: each step skips what already exists (see the module docstring).
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        "ALTER TABLE bookings.provider_service ADD COLUMN IF NOT EXISTS "
        "price_minor integer"
    )
    op.execute(
        "ALTER TABLE bookings.provider_service ADD COLUMN IF NOT EXISTS "
        "duration_minutes integer"
    )
    # Literal SQL: no string building.
    op.execute(
        """
        DO $do$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'provider_service_price_check'
                  AND conrelid = 'bookings.provider_service'::regclass
            ) THEN
                ALTER TABLE bookings.provider_service
                    ADD CONSTRAINT provider_service_price_check
                    CHECK (price_minor IS NULL OR price_minor >= 0) NOT VALID;
            END IF;
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'provider_service_duration_check'
                  AND conrelid = 'bookings.provider_service'::regclass
            ) THEN
                ALTER TABLE bookings.provider_service
                    ADD CONSTRAINT provider_service_duration_check
                    CHECK (duration_minutes IS NULL
                           OR (duration_minutes >= 5 AND duration_minutes <= 720))
                    NOT VALID;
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
            op.execute(
                f"ALTER TABLE bookings.provider_service VALIDATE CONSTRAINT {PRICE_CHECK}"
            )
            op.execute(
                "ALTER TABLE bookings.provider_service "
                f"VALIDATE CONSTRAINT {DURATION_CHECK}"
            )
        finally:
            op.execute("RESET lock_timeout")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        f"ALTER TABLE bookings.provider_service DROP CONSTRAINT IF EXISTS {PRICE_CHECK}"
    )
    op.execute(
        "ALTER TABLE bookings.provider_service "
        f"DROP CONSTRAINT IF EXISTS {DURATION_CHECK}"
    )
    op.drop_column("provider_service", "duration_minutes", schema="bookings")
    op.drop_column("provider_service", "price_minor", schema="bookings")
