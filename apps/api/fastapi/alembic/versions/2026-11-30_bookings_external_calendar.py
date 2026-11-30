"""Bookings: external ICS calendars per provider (issue #1977, slice 1). Two new tables.

- ``bookings.external_calendar_feed``: one row per provider with an external ICS
  calendar. The URL is stored as given (a secret token, never logged or echoed),
  with the enabled flag, the stale window, the last attempt and last success, a
  short error code and the count of recurring series not expanded.
- ``bookings.external_busy_period``: the busy periods read from each feed (naive
  UTC, no title or reason), removed with their feed.

Additive: nothing existing is altered. The tables are new and empty, so their
constraints are created with the table in one transaction (no validation scan of
live rows is needed). Re-runnable: each table is created only when it is missing,
so a retry after a failure skips what exists. The downgrade drops only these two
tables.

Revision ID: bookingexternalcal20261130
Revises: bookingproviderprice20261130
"""

import sqlalchemy as sa

from alembic import context, op

revision = "bookingexternalcal20261130"
down_revision = "bookingproviderprice20261130"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # The foreign keys below take a lock on bookings.provider: fail fast rather than
    # queue behind live traffic. Transaction-scoped, so it ends with the migration.
    op.execute("SET LOCAL lock_timeout = '5s'")
    # Offline (``--sql``) there is no database to inspect: both tables are emitted.
    if context.is_offline_mode():
        missing_feed = missing_busy = True
    else:
        inspector = sa.inspect(op.get_bind())
        missing_feed = not inspector.has_table(
            "external_calendar_feed", schema="bookings"
        )
        missing_busy = not inspector.has_table(
            "external_busy_period", schema="bookings"
        )
    if missing_feed:
        op.create_table(
            "external_calendar_feed",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("organisation_id", sa.String(100), nullable=False),
            sa.Column("provider_id", sa.Uuid(), nullable=False),
            sa.Column("url", sa.String(2048), nullable=False),
            sa.Column("enabled", sa.Boolean(), nullable=False),
            sa.Column("stale_after_minutes", sa.Integer(), nullable=False),
            sa.Column("created_by", sa.Uuid(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.Column("last_attempt_at", sa.DateTime(), nullable=True),
            sa.Column("last_success_at", sa.DateTime(), nullable=True),
            sa.Column("last_error", sa.String(40), nullable=True),
            sa.Column("recurring_skipped", sa.Integer(), nullable=False),
            sa.CheckConstraint(
                "stale_after_minutes BETWEEN 15 AND 1440",
                name="stale_window",
            ),
            sa.CheckConstraint(
                "recurring_skipped >= 0",
                name="recurring",
            ),
            sa.ForeignKeyConstraint(
                ["organisation_id"],
                ["org.organisation.id"],
                name="external_calendar_feed_organisation_id_fkey",
            ),
            sa.ForeignKeyConstraint(
                ["provider_id"],
                ["bookings.provider.id"],
                name="external_calendar_feed_provider_id_fkey",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["created_by"],
                ["user.id"],
                name="external_calendar_feed_created_by_fkey",
                ondelete="SET NULL",
            ),
            sa.PrimaryKeyConstraint("id", name="external_calendar_feed_pkey"),
            sa.UniqueConstraint(
                "provider_id", name="external_calendar_feed_provider_key"
            ),
            schema="bookings",
        )
        op.create_index(
            "ix_external_calendar_feed_organisation",
            "external_calendar_feed",
            ["organisation_id"],
            schema="bookings",
        )

    if missing_busy:
        op.create_table(
            "external_busy_period",
            sa.Column("id", sa.Uuid(), nullable=False),
            sa.Column("feed_id", sa.Uuid(), nullable=False),
            sa.Column("starts_at", sa.DateTime(), nullable=False),
            sa.Column("ends_at", sa.DateTime(), nullable=False),
            sa.CheckConstraint("ends_at > starts_at", name="period"),
            sa.ForeignKeyConstraint(
                ["feed_id"],
                ["bookings.external_calendar_feed.id"],
                name="external_busy_period_feed_id_fkey",
                ondelete="CASCADE",
            ),
            sa.PrimaryKeyConstraint("id", name="external_busy_period_pkey"),
            schema="bookings",
        )
        op.create_index(
            "ix_external_busy_period_feed_starts",
            "external_busy_period",
            ["feed_id", "starts_at"],
            schema="bookings",
        )


def downgrade() -> None:
    op.drop_table("external_busy_period", schema="bookings")
    op.drop_table("external_calendar_feed", schema="bookings")
