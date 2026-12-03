"""Rehearse the row-level security policy migration (bookingsrls20261202, #2194).

Two policies each on ``bookings.customer`` and ``bookings.customer_note_version``,
created but not switched on (ADR-0071 step 2), and an index on the notes' tenant
column. Like the other bookings rehearsals it uses an autocommit connection, runs each
step as ``alembic/env.py`` does, and leaves the test database at head. The single-head
guard is tests/test_main_migration_head.py.
"""

import os
from collections.abc import AsyncIterator, Callable
from io import StringIO
from types import ModuleType

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, text
from sqlalchemy.ext.asyncio import AsyncSession

from src.config import settings
from src.database import engine
from tests.database_target import require_owned_database

REVISION = "bookingsrls20261202"
PARENT = "contactemailhashidx20261202"
INDEX = "customer_note_version_organisation_id_idx"
POLICIES = {
    ("customer", "audited_bypass"),
    ("customer", "tenant_isolation"),
    ("customer_note_version", "audited_bypass"),
    ("customer_note_version", "tenant_isolation"),
}


def _target():
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    return target


def _run(connection: Connection, step: Callable[[], None]) -> None:
    """Run one migration step as alembic's env.py runs it: inside begin_transaction."""
    connection.commit()
    context = MigrationContext.configure(connection)
    with Operations.context(context), context.begin_transaction():
        step()
    connection.commit()


def _policies(connection: Connection) -> dict[tuple[str, str], tuple[str, str]]:
    rows = connection.execute(
        text(
            "SELECT tablename, policyname, qual, with_check FROM pg_policies "
            "WHERE schemaname = 'bookings'"
        )
    )
    return {(row[0], row[1]): (row[2], row[3]) for row in rows}


def _switched_on(connection: Connection) -> set[str]:
    rows = connection.execute(
        text(
            "SELECT c.relname FROM pg_class c "
            "JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'bookings' "
            "AND (c.relrowsecurity OR c.relforcerowsecurity)"
        )
    )
    return {row[0] for row in rows}


def _has_index(connection: Connection) -> bool:
    found = connection.execute(
        text("SELECT to_regclass(:name) IS NOT NULL"), {"name": f"bookings.{INDEX}"}
    ).scalar_one()
    return bool(found)


@pytest.fixture
async def migrated(
    db_async: AsyncSession,
) -> AsyncIterator[tuple[Connection, ModuleType]]:
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = _target()
    assert target.down_revision == PARENT
    with engine.connect() as raw:
        connection = raw.execution_options(isolation_level="AUTOCOMMIT")
        try:
            yield connection, target.module
        finally:
            if not _has_index(connection):
                _run(connection, target.module.upgrade)
            connection.commit()


def test_head_has_the_policies_and_leaves_them_switched_off(
    migrated: tuple[Connection, ModuleType],
) -> None:
    connection, _migration = migrated
    policies = _policies(connection)
    assert set(policies) == POLICIES
    for (_table, name), (using, check) in policies.items():
        setting = (
            "app.organisation_id" if name == "tenant_isolation" else "app.rls_bypass"
        )
        # Read through a sub-select: planned once per statement, not per row.
        function = (
            "NULLIF(current_setting"
            if name == "tenant_isolation"
            else "current_setting"
        )
        assert f"( SELECT {function}('{setting}'::text, true)" in using
        assert using == check
    assert _switched_on(connection) == set()
    assert _has_index(connection)


def test_downgrade_removes_it_all_and_upgrade_puts_it_back(
    migrated: tuple[Connection, ModuleType],
) -> None:
    connection, migration = migrated
    # Step 3 may have switched the tables on: the downgrade switches them off first.
    for table in ("customer", "customer_note_version"):
        connection.execute(
            text(f"ALTER TABLE bookings.{table} ENABLE ROW LEVEL SECURITY")
        )
    _run(connection, migration.downgrade)
    assert _policies(connection) == {}
    assert _switched_on(connection) == set()
    assert not _has_index(connection)

    _run(connection, migration.upgrade)
    assert set(_policies(connection)) == POLICIES
    assert _switched_on(connection) == set()
    assert _has_index(connection)


def test_a_second_run_and_an_invalid_index_leftover_are_repaired(
    migrated: tuple[Connection, ModuleType],
) -> None:
    """A failed index build leaves committed policies and maybe an INVALID index; the
    upgrade run again must succeed and leave a valid index."""
    connection, migration = migrated
    _run(connection, migration.upgrade)  # policies already exist: no error
    assert set(_policies(connection)) == POLICIES

    connection.execute(
        text(
            "UPDATE pg_index SET indisvalid = false WHERE indexrelid = "
            "to_regclass(:name)"
        ),
        {"name": f"bookings.{INDEX}"},
    )
    _run(connection, migration.upgrade)
    valid = connection.execute(
        text("SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass(:name)"),
        {"name": f"bookings.{INDEX}"},
    ).scalar_one()
    assert valid is True
    assert set(_policies(connection)) == POLICIES


def test_offline_sql_commits_before_the_concurrent_index() -> None:
    """``alembic upgrade --sql`` wraps the run in BEGIN; CREATE INDEX CONCURRENTLY
    must come after a COMMIT, never inside the transaction block."""
    buffer = StringIO()
    context = MigrationContext.configure(
        dialect_name="postgresql",
        opts={"as_sql": True, "output_buffer": buffer, "transactional_ddl": True},
    )
    with Operations.context(context), context.begin_transaction():
        _target().module.upgrade()
    sql = buffer.getvalue()
    concurrent = sql.index("CREATE INDEX CONCURRENTLY")
    assert "COMMIT" in sql[:concurrent]
    assert sql.rfind("BEGIN", 0, concurrent) < sql.rfind("COMMIT", 0, concurrent)
    assert "REINDEX" not in sql  # the pg_index check is online only
