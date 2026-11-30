"""Rehearse the waitlist migration (bookingwaitlist20261130, #2054 gap 8).

Additive: one profile column (``waitlist_enabled``, default false) and one table
(``bookings.waitlist_entry``) with three CHECK constraints added NOT VALID and then
validated after commit. Like the reminder lead time rehearsal, it runs each step on
an autocommit connection, as ``alembic/env.py`` does, and restores the test database
afterwards.
"""

import os
from collections.abc import AsyncIterator, Callable
from pathlib import Path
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

REVISION = "bookingwaitlist20261130"
PARENT = "bookingproviderprice20261130"
COLUMN = "waitlist_enabled"
TABLE = "waitlist_entry"
CHECKS = (
    "waitlist_entry_status_check",
    "waitlist_entry_window_check",
    "waitlist_entry_notify_count_check",
)


def _target():
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    return target


@pytest.fixture
async def rehearsal(
    db_async: AsyncSession,
) -> AsyncIterator[tuple[Connection, ModuleType]]:
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = _target()
    assert target.down_revision == PARENT
    with engine.connect() as raw:
        connection = raw.execution_options(isolation_level="AUTOCOMMIT")
        was_applied = _table_exists(connection)
        _drop_added(connection)
        try:
            yield connection, target.module
        finally:
            _drop_added(connection)
            if was_applied:
                _run(connection, target.module.upgrade)
            connection.commit()


def _run(connection: Connection, step: Callable[[], None]) -> None:
    """Run one step as alembic's env.py does: inside begin_transaction."""
    connection.commit()
    context = MigrationContext.configure(connection)
    with Operations.context(context), context.begin_transaction():
        step()
    connection.commit()


def _drop_added(connection: Connection) -> None:
    connection.commit()
    connection.execute(text(f"DROP TABLE IF EXISTS bookings.{TABLE}"))
    connection.execute(
        text(f"ALTER TABLE bookings.profile DROP COLUMN IF EXISTS {COLUMN}")
    )
    connection.commit()


def _table_exists(connection: Connection) -> bool:
    return bool(
        connection.execute(
            text(f"SELECT to_regclass('bookings.{TABLE}') IS NOT NULL")
        ).scalar()
    )


_COLUMN_EXISTS = (
    "SELECT EXISTS (SELECT 1 FROM information_schema.columns "
    "WHERE table_schema = 'bookings' AND table_name = 'profile' "
    "AND column_name = 'waitlist_enabled')"
)
_COLUMN_DEFAULT = (
    "SELECT column_default FROM information_schema.columns "
    "WHERE table_schema = 'bookings' AND table_name = 'profile' "
    "AND column_name = 'waitlist_enabled'"
)


def _column_exists(connection: Connection) -> bool:
    return bool(connection.execute(text(_COLUMN_EXISTS)).scalar())


def _validated(connection: Connection) -> dict[str, bool]:
    rows = connection.execute(
        text(
            "SELECT c.conname, c.convalidated FROM pg_constraint c "
            "JOIN pg_class t ON t.oid = c.conrelid "
            "JOIN pg_namespace n ON n.oid = t.relnamespace "
            "WHERE n.nspname = 'bookings' AND t.relname = :table"
        ),
        {"table": TABLE},
    )
    found = dict(rows.all())
    return {name: found[name] for name in CHECKS if name in found}


def test_the_revision_is_in_the_chain() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    chain = {
        rev.revision for rev in script.iterate_revisions(script.get_heads(), "base")
    }
    assert REVISION in chain


def test_upgrade_creates_the_table_the_switch_and_validated_checks(
    rehearsal: tuple[Connection, ModuleType],
) -> None:
    connection, migration = rehearsal
    assert not _table_exists(connection)
    _run(connection, migration.upgrade)
    assert _table_exists(connection)
    assert _column_exists(connection)
    assert _validated(connection) == dict.fromkeys(CHECKS, True)
    default = connection.execute(text(_COLUMN_DEFAULT)).scalar()
    assert "false" in str(default).lower()


def test_a_rerun_after_a_failed_validation_completes(
    rehearsal: tuple[Connection, ModuleType],
) -> None:
    # A deploy that failed on VALIDATE leaves the table, the column and the NOT VALID
    # checks committed with the revision unstamped; the next run must finish.
    connection, migration = rehearsal
    _run(connection, migration.upgrade)
    connection.execute(
        text(f"ALTER TABLE bookings.{TABLE} DROP CONSTRAINT {CHECKS[0]}")
    )
    connection.execute(
        text(
            f"ALTER TABLE bookings.{TABLE} ADD CONSTRAINT {CHECKS[0]} "
            "CHECK (status IN ('active', 'booked', 'left', 'removed', 'expired')) NOT VALID"
        )
    )
    connection.commit()
    assert _validated(connection)[CHECKS[0]] is False

    _run(connection, migration.upgrade)
    assert _validated(connection) == dict.fromkeys(CHECKS, True)
    _run(connection, migration.upgrade)
    assert _table_exists(connection)


def test_the_validation_runs_after_the_table_has_committed() -> None:
    # The checks are added NOT VALID, the table commits, then VALIDATE runs in an
    # autocommit_block, so no scan holds the ACCESS EXCLUSIVE lock.
    source = _target().module.__file__
    assert source is not None
    body = Path(source).read_text(encoding="utf-8").split("def downgrade()", 1)[0]
    block = body.index("autocommit_block()")
    assert body.index("NOT VALID") < block < body.index("VALIDATE CONSTRAINT")


def test_downgrade_drops_only_what_it_added(
    rehearsal: tuple[Connection, ModuleType],
) -> None:
    connection, migration = rehearsal
    _run(connection, migration.upgrade)
    _run(connection, migration.downgrade)
    assert not _table_exists(connection)
    assert not _column_exists(connection)
