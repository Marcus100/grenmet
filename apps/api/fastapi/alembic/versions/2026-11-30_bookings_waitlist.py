"""Bookings waitlist for fully booked days (#2054, gap 8).

Additive, re-runnable, nothing existing is rewritten:

- ``bookings.profile.waitlist_enabled`` (not null, default false): the business
  switch. Off for every existing business.
- ``bookings.waitlist_entry``: one row per customer waiting for one service on one
  local date, with an optional provider and time window. ``contact_id`` links the
  person (erasure deletes the row). A partial unique index allows one active entry
  per (organisation, contact, service, date); a partial index serves the matching
  query when a slot opens.

Every step uses ``IF NOT EXISTS`` or a guard, so a deploy that failed part way can
run again. The table is new and empty, so its indexes are built in place (nothing
reads it until this release's code runs). The CHECK constraints are added NOT VALID,
then validated after the table commit under a short lock timeout (the same pattern
as the reminder lead time). The downgrade drops the table and the column only.

Revision ID: bookingwaitlist20261130
Revises: bookingproviderprice20261130
"""

from alembic import op

revision = "bookingwaitlist20261130"
down_revision = "bookingproviderprice20261130"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        "ALTER TABLE bookings.profile ADD COLUMN IF NOT EXISTS "
        "waitlist_enabled boolean NOT NULL DEFAULT false"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS bookings.waitlist_entry (
            id uuid NOT NULL,
            organisation_id varchar(100) NOT NULL,
            service_id uuid NOT NULL,
            provider_id uuid NULL,
            contact_id varchar(100) NOT NULL,
            wanted_on date NOT NULL,
            window_from smallint NOT NULL,
            window_to smallint NOT NULL,
            status varchar(12) NOT NULL,
            notify_count integer NOT NULL DEFAULT 0,
            notified_at timestamp without time zone NULL,
            expires_at timestamp without time zone NOT NULL,
            closed_at timestamp without time zone NULL,
            created_at timestamp without time zone NOT NULL,
            CONSTRAINT waitlist_entry_pkey PRIMARY KEY (id),
            CONSTRAINT waitlist_entry_organisation_id_fkey
                FOREIGN KEY (organisation_id) REFERENCES org.organisation (id),
            CONSTRAINT waitlist_entry_service_id_fkey
                FOREIGN KEY (service_id) REFERENCES bookings.service (id),
            CONSTRAINT waitlist_entry_provider_id_fkey
                FOREIGN KEY (provider_id) REFERENCES bookings.provider (id)
                ON DELETE SET NULL,
            CONSTRAINT waitlist_entry_contact_id_fkey
                FOREIGN KEY (contact_id) REFERENCES org.contact (id)
        )
        """
    )
    # Guarded and NOT VALID: no scan runs under the lock. Validated after the commit.
    op.execute(
        """
        DO $do$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'waitlist_entry_status_check'
                  AND conrelid = 'bookings.waitlist_entry'::regclass
            ) THEN
                ALTER TABLE bookings.waitlist_entry
                    ADD CONSTRAINT waitlist_entry_status_check
                    CHECK (status IN ('active', 'booked', 'left', 'removed', 'expired'))
                    NOT VALID;
            END IF;
        END
        $do$
        """
    )
    op.execute(
        """
        DO $do$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'waitlist_entry_window_check'
                  AND conrelid = 'bookings.waitlist_entry'::regclass
            ) THEN
                ALTER TABLE bookings.waitlist_entry
                    ADD CONSTRAINT waitlist_entry_window_check
                    CHECK (window_from >= 0 AND window_to <= 1440 AND window_to > window_from)
                    NOT VALID;
            END IF;
        END
        $do$
        """
    )
    op.execute(
        """
        DO $do$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'waitlist_entry_notify_count_check'
                  AND conrelid = 'bookings.waitlist_entry'::regclass
            ) THEN
                ALTER TABLE bookings.waitlist_entry
                    ADD CONSTRAINT waitlist_entry_notify_count_check
                    CHECK (notify_count BETWEEN 0 AND 3) NOT VALID;
            END IF;
        END
        $do$
        """
    )
    # The table was created above and is empty: nothing reads it before this code runs.
    op.execute(
        "CREATE INDEX IF NOT EXISTS bookings_waitlist_entry_organisation_id_idx "
        "ON bookings.waitlist_entry (organisation_id)"  # migration-safety: new empty table
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS bookings_waitlist_entry_contact_id_idx "
        "ON bookings.waitlist_entry (contact_id)"  # migration-safety: new empty table
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS waitlist_entry_closed "
        "ON bookings.waitlist_entry (closed_at)"  # migration-safety: new empty table
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS waitlist_entry_active_key "
        "ON bookings.waitlist_entry (organisation_id, contact_id, service_id, wanted_on) "
        "WHERE status = 'active'"  # migration-safety: new empty table
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS waitlist_entry_match "
        "ON bookings.waitlist_entry (organisation_id, service_id, wanted_on) "
        "WHERE status = 'active'"  # migration-safety: new empty table
    )
    # Commits the table above first: the validation scans must not run under its
    # lock. VALIDATE on an already valid constraint is a no-op.
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '5s'")
        try:
            op.execute(
                "ALTER TABLE bookings.waitlist_entry "
                "VALIDATE CONSTRAINT waitlist_entry_status_check"
            )
            op.execute(
                "ALTER TABLE bookings.waitlist_entry "
                "VALIDATE CONSTRAINT waitlist_entry_window_check"
            )
            op.execute(
                "ALTER TABLE bookings.waitlist_entry "
                "VALIDATE CONSTRAINT waitlist_entry_notify_count_check"
            )
        finally:
            op.execute("RESET lock_timeout")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS bookings.waitlist_entry")
    op.execute("ALTER TABLE bookings.profile DROP COLUMN IF EXISTS waitlist_enabled")
