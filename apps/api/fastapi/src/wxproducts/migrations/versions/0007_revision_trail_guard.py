"""Make the product and aviation revision trails append-only in the database.

``authored_product_revisions`` and ``aviation_draft_revisions`` are the change
history of the weather products (#2906). They were immutable by convention only.
Triggers now refuse UPDATE, DELETE and TRUNCATE on both from the application and
any ordinary role, as migration 0006 does for ``tropical_system_changes``. It is
not a hard guarantee: the table owner or a superuser can still disable or drop a
trigger. Expand only: nothing is dropped; the downgrade removes the guards.
"""

from alembic import op

revision = "wxproducts_0007"
down_revision = "wxproducts_0006"
branch_labels = None
depends_on = None

TABLES = ("authored_product_revisions", "aviation_draft_revisions")


def _install_guard(table: str) -> None:
    function = f"{table}_append_only"
    # Reviewed: this only refuses writes. It creates a function that raises, and
    # two triggers that call it (row level for UPDATE and DELETE, statement level
    # for TRUNCATE). Nothing is dropped or altered.
    op.execute(
        f"""CREATE FUNCTION {function}() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION '{table} is append-only'
                USING ERRCODE = 'insufficient_privilege';
        END;
        $$"""
    )
    op.execute(
        f"""CREATE TRIGGER {table}_append_only_rows
        BEFORE UPDATE OR DELETE ON {table}
        FOR EACH ROW EXECUTE FUNCTION {function}()"""
    )
    op.execute(
        f"""CREATE TRIGGER {table}_append_only_truncate
        BEFORE TRUNCATE ON {table}
        FOR EACH STATEMENT EXECUTE FUNCTION {function}()"""
    )


def _remove_guard(table: str) -> None:
    op.execute(f"DROP TRIGGER {table}_append_only_truncate ON {table}")
    op.execute(f"DROP TRIGGER {table}_append_only_rows ON {table}")
    op.execute(f"DROP FUNCTION {table}_append_only()")


def upgrade() -> None:
    for table in TABLES:
        _install_guard(table)  # migration-safety: no destructive ops


def downgrade() -> None:
    for table in TABLES:
        _remove_guard(table)
