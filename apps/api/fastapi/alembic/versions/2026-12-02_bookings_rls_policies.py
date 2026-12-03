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
  one). It is built CONCURRENTLY after the policies commit, so writes are never
  blocked.

Re-running after a failure is safe: each policy is created only if it does not exist, a
leftover INVALID index from a killed concurrent build is dropped before the build,
and the index is skipped when it is already valid. The index step runs outside the
transaction (``autocommit_block``), so the policies are already committed if it fails
and the revision is not stamped; run the upgrade again.

The downgrade switches row-level security off first (step 3 may have turned it on;
dropping the policies with it on would hide every row), then drops the policies and
the index.

Revision ID: bookingsrls20261202
Revises: contactemailhashidx20261202
"""

import sqlalchemy as sa

from alembic import op

revision = "bookingsrls20261202"
down_revision = "contactemailhashidx20261202"
branch_labels = None
depends_on = None

NOTE_ORG_INDEX = "customer_note_version_organisation_id_idx"


_TENANT = "(SELECT NULLIF(current_setting('app.organisation_id', true), ''))"
_BYPASS = "(SELECT current_setting('app.rls_bypass', true)) = 'on'"


_POLICY_TEMPLATE = (
    "DO $do$ BEGIN "
    "IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'bookings' "
    "AND tablename = '{table}' AND policyname = '{name}') THEN "
    "CREATE POLICY {name} ON bookings.{table} AS PERMISSIVE FOR ALL TO PUBLIC "
    "USING ({using}) WITH CHECK ({using}); "
    "END IF; END $do$"
)


def _policy(table: str, name: str, using: str) -> None:
    """Create the policy unless it exists, so a run after a failure (the index step
    below commits the policies first) does not stop on 'already exists'."""
    statement = (
        _POLICY_TEMPLATE.replace("{table}", table)
        .replace("{name}", name)
        .replace("{using}", using)
    )
    op.execute(statement)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '5s'")
    for table in ("customer", "customer_note_version"):
        _policy(
            table,  # migration-safety: no destructive ops
            "tenant_isolation",
            f"organisation_id = {_TENANT}",
        )
        _policy(
            table,  # migration-safety: no destructive ops
            "audited_bypass",
            _BYPASS,
        )
    # The policies are guarded (created only when missing), so the upgrade can run
    # again. The index is then built CONCURRENTLY outside the transaction, in an
    # autocommit block (offline --sql output gets COMMIT, the statement, BEGIN), so
    # writes to the notes table are never blocked by its build. The table's size is
    # not known from the repository, so the safe form is used. The revision is not
    # stamped until upgrade() returns: if the index step fails, the policies stay
    # committed and a re-run repairs what is left. A killed concurrent build leaves
    # an INVALID index that IF NOT EXISTS would skip; the re-run rebuilds it with
    # REINDEX CONCURRENTLY (online only: it needs to read pg_index).
    migration = op.get_context()
    with migration.autocommit_block():
        # SET LOCAL above does not carry into this block: set it again here.
        op.execute("SET lock_timeout = '5s'")
        try:
            if not migration.as_sql:
                invalid = (
                    op.get_bind()
                    .execute(
                        sa.text(
                            "SELECT 1 FROM pg_index i "
                            "JOIN pg_class c ON c.oid = i.indexrelid "
                            "JOIN pg_namespace n ON n.oid = c.relnamespace "
                            "WHERE n.nspname = 'bookings' AND c.relname = :name "
                            "AND NOT i.indisvalid"
                        ),
                        {"name": NOTE_ORG_INDEX},
                    )
                    .first()
                )
                if invalid is not None:
                    op.execute(
                        "REINDEX INDEX CONCURRENTLY "
                        "bookings.customer_note_version_organisation_id_idx"
                    )
            # Offline: if an earlier run was killed, check pg_index for an INVALID
            # customer_note_version_organisation_id_idx by hand and REINDEX it.
            op.execute(
                "CREATE INDEX CONCURRENTLY IF NOT EXISTS "
                "customer_note_version_organisation_id_idx "
                "ON bookings.customer_note_version (organisation_id)"
            )
        finally:
            op.execute("RESET lock_timeout")


def downgrade() -> None:
    op.execute(f"DROP INDEX IF EXISTS bookings.{NOTE_ORG_INDEX}")
    for table in ("customer", "customer_note_version"):
        op.execute(f"ALTER TABLE bookings.{table} DISABLE ROW LEVEL SECURITY")
        op.execute(f"DROP POLICY IF EXISTS audited_bypass ON bookings.{table}")
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON bookings.{table}")
