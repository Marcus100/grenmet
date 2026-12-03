"""Bookings: row-level security policies for customers and client notes (#2194).

ADR-0071 step 2, the tests-only pilot. Additive and inert in every environment:

- Two policies on ``bookings.customer`` and two on ``bookings.customer_note_version``.
  ``tenant_isolation`` lets a transaction see and write only the rows of the
  organisation named by ``app.organisation_id`` (``src/rls.py`` sets it per
  transaction); ``audited_bypass`` lets a transaction with ``app.rls_bypass = 'on'``
  see every row (worker jobs and manage links, each logged with its reason). With
  neither setting no row matches: the policies fail closed. Each setting is read
  through a sub-select so Postgres evaluates it once per statement, not per row.
- Row-level security is NOT enabled on either table. A policy does nothing until
  ``ALTER TABLE ... ENABLE ROW LEVEL SECURITY``; that is step 3, after the owner
  approves the ADR, so production and staging read and write exactly as before. The
  tests enable it on their own database.
- The tenant column of ``customer_note_version`` gets an index (``customer`` has
  one). The table is days old with a handful of rows, so the index is built in the
  CONCURRENTLY after the policies commit, so writes are never blocked.

The downgrade switches row-level security off first (step 3 may have turned it on;
dropping the policies with it on would hide every row), then drops the policies and
the index.

Revision ID: bookingsrls20261202
Revises: authsessionstepup20261201
"""

from alembic import op

revision = "bookingsrls20261202"
down_revision = "authsessionstepup20261201"
branch_labels = None
depends_on = None

NOTE_ORG_INDEX = "customer_note_version_organisation_id_idx"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    op.execute(
        "CREATE POLICY tenant_isolation ON bookings.customer "
        "AS PERMISSIVE FOR ALL TO PUBLIC "
        "USING (organisation_id = (SELECT NULLIF(current_setting('app.organisation_id', true), ''))) "
        "WITH CHECK (organisation_id = "
        "(SELECT NULLIF(current_setting('app.organisation_id', true), '')))"
    )
    op.execute(
        "CREATE POLICY audited_bypass ON bookings.customer "
        "AS PERMISSIVE FOR ALL TO PUBLIC "
        "USING ((SELECT current_setting('app.rls_bypass', true)) = 'on') "
        "WITH CHECK ((SELECT current_setting('app.rls_bypass', true)) = 'on')"
    )
    op.execute(
        "CREATE POLICY tenant_isolation ON bookings.customer_note_version "
        "AS PERMISSIVE FOR ALL TO PUBLIC "
        "USING (organisation_id = (SELECT NULLIF(current_setting('app.organisation_id', true), ''))) "
        "WITH CHECK (organisation_id = "
        "(SELECT NULLIF(current_setting('app.organisation_id', true), '')))"
    )
    op.execute(
        "CREATE POLICY audited_bypass ON bookings.customer_note_version "
        "AS PERMISSIVE FOR ALL TO PUBLIC "
        "USING ((SELECT current_setting('app.rls_bypass', true)) = 'on') "
        "WITH CHECK ((SELECT current_setting('app.rls_bypass', true)) = 'on')"
    )
    # The policies commit first; the index is then built CONCURRENTLY outside the
    # transaction, so writes to the notes table are never blocked by its build. The
    # table's size is not known from the repository, so the safe form is used. Skips
    # an index that already exists, so a failed run can simply run again (a failed
    # concurrent build leaves an invalid index: drop it, then run again).
    migration = op.get_context()
    if migration.as_sql:
        op.execute(
            "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
            "customer_note_version_organisation_id_idx "
            "ON bookings.customer_note_version (organisation_id)"
        )
        return
    with migration.autocommit_block():
        op.execute(
            "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
            "customer_note_version_organisation_id_idx "
            "ON bookings.customer_note_version (organisation_id)"
        )


def downgrade() -> None:
    op.execute(f"DROP INDEX IF EXISTS bookings.{NOTE_ORG_INDEX}")
    for table in ("customer", "customer_note_version"):
        op.execute(f"ALTER TABLE bookings.{table} DISABLE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS audited_bypass ON bookings.{table}")
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON bookings.{table}")
