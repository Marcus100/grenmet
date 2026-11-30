"""Make the tropical change trail append-only in the database.

The trail was append-only by convention only. A trigger now refuses UPDATE,
DELETE and TRUNCATE on ``tropical_system_changes`` from the application and any
ordinary role. It is not a hard guarantee: the table owner or a superuser can still
disable or drop the trigger.
New rows keep the user id and no longer store a name: the name is looked up
when the trail is shown, so ``actor_name`` becomes nullable (existing rows keep
theirs). Expand only: nothing is dropped. The downgrade removes the guard and
restores NOT NULL, filling any missing names from the user id.
"""

from alembic import op

revision = "wxproducts_0006"
down_revision = "wxproducts_0005"
branch_labels = None
depends_on = None

TABLE = "tropical_system_changes"
FUNCTION = "tropical_system_changes_append_only"


def _install_guard() -> None:
    # Reviewed: this only refuses writes. It creates a function that raises, and
    # two triggers that call it (row level for UPDATE and DELETE, statement level
    # for TRUNCATE, which row triggers never see). Nothing is dropped or altered.
    op.execute(
        f"""CREATE FUNCTION {FUNCTION}() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION '{TABLE} is append-only'
                USING ERRCODE = 'insufficient_privilege';
        END;
        $$"""
    )
    op.execute(
        f"""CREATE TRIGGER {TABLE}_append_only_rows
        BEFORE UPDATE OR DELETE ON {TABLE}
        FOR EACH ROW EXECUTE FUNCTION {FUNCTION}()"""
    )
    op.execute(
        f"""CREATE TRIGGER {TABLE}_append_only_truncate
        BEFORE TRUNCATE ON {TABLE}
        FOR EACH STATEMENT EXECUTE FUNCTION {FUNCTION}()"""
    )


def _remove_guard() -> None:
    op.execute(f"DROP TRIGGER {TABLE}_append_only_truncate ON {TABLE}")
    op.execute(f"DROP TRIGGER {TABLE}_append_only_rows ON {TABLE}")
    op.execute(f"DROP FUNCTION {FUNCTION}()")


def upgrade() -> None:
    op.alter_column(TABLE, "actor_name", nullable=True)
    _install_guard()  # migration-safety: no destructive ops


def downgrade() -> None:
    # The guard refuses UPDATE, so it is removed before the names are backfilled
    # from the user id and the column is made NOT NULL again.
    _remove_guard()
    op.execute(
        "UPDATE tropical_system_changes SET actor_name = actor_id "
        "WHERE actor_name IS NULL"
    )
    op.alter_column(TABLE, "actor_name", nullable=False)
