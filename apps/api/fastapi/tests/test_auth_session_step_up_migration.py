"""Rehearse the step-up migration (authsessionstepup20261201, ADR-0070 step 2).

Adds ``session.step_up_verified_at``: one nullable timestamptz column, no default, so
existing rows stay NULL. Like ``tests/test_auth_session_reuse_migration.py`` it uses an
autocommit connection, runs each step as ``alembic/env.py`` does, and restores the test
database to head afterwards. The single-head guard is tests/test_main_migration_head.py.
"""

import os
from collections.abc import AsyncIterator, Callable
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

REVISION = "authsessionstepup20261201"
PARENT = "contactlastaccount20261202"
COLUMN = "step_up_verified_at"


def _target():
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    return target


@pytest.fixture
async def before_migration(
    db_async: AsyncSession,
) -> AsyncIterator[tuple[Connection, ModuleType]]:
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = _target()
    assert target.down_revision == PARENT
    with engine.connect() as raw:
        connection = raw.execution_options(isolation_level="AUTOCOMMIT")
        # The test database sits at head, so the column exists before the test.
        was_applied = COLUMN in _session_columns(connection)
        _drop_added(connection)
        try:
            yield connection, target.module
        finally:
            _drop_added(connection)
            if was_applied:
                _run(connection, target.module.upgrade)
            connection.commit()


def _run(connection: Connection, step: Callable[[], None]) -> None:
    """Run one migration step as alembic's env.py runs it: inside begin_transaction."""
    connection.commit()
    context = MigrationContext.configure(connection)
    with Operations.context(context), context.begin_transaction():
        step()
    connection.commit()


def _drop_added(connection: Connection) -> None:
    connection.commit()
    connection.execute(text(f'ALTER TABLE "session" DROP COLUMN IF EXISTS {COLUMN}'))
    connection.commit()


def _session_columns(connection: Connection) -> set[str]:
    rows = connection.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name = 'session'"
        )
    )
    return {row[0] for row in rows}


def _column_shape(connection: Connection) -> tuple[str, str, str | None]:
    row = connection.execute(
        text(
            "SELECT data_type, is_nullable, column_default "
            "FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name = 'session' "
            "AND column_name = :name"
        ),
        {"name": COLUMN},
    ).one()
    return row[0], row[1], row[2]


def test_the_revision_is_in_the_chain() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    chain = {
        rev.revision for rev in script.iterate_revisions(script.get_heads(), "base")
    }
    assert REVISION in chain
    assert _target().down_revision == PARENT


def test_upgrade_adds_a_nullable_timestamptz_without_a_default(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    assert COLUMN not in _session_columns(connection)
    _run(connection, migration.upgrade)
    assert _column_shape(connection) == (
        "timestamp with time zone",
        "YES",
        None,
    )


def test_a_rerun_is_harmless(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    _run(connection, migration.upgrade)
    assert COLUMN in _session_columns(connection)


def test_existing_rows_stay_null(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    unset = connection.execute(
        text('SELECT count(*) FROM "session" WHERE step_up_verified_at IS NOT NULL')
    ).scalar()
    assert unset == 0


def test_downgrade_drops_only_what_it_added(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    before = _session_columns(connection)
    _run(connection, migration.downgrade)
    after = _session_columns(connection)
    assert before - after == {COLUMN}
    assert {"session_token", "expires_at", "mfa_verified_at", "user_id"} <= after
