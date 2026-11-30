"""Rehearse the rebooking reminder migration (bookingrebook20261129, #2054).

It builds its partial index CONCURRENTLY, which cannot run inside a transaction,
so this follows ``tests/contacts/test_email_variant_migration.py``: an autocommit
connection, each step wrapped as ``alembic/env.py`` wraps a run, and a teardown
that puts the schema back as the test database had it.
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

REVISION = "bookingrebook20261129"


@pytest.fixture
async def before_migration(
    db_async: AsyncSession,
) -> AsyncIterator[tuple[Connection, ModuleType]]:
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    assert target.down_revision == "schemarelease20261128"
    with engine.connect() as raw:
        connection = raw.execution_options(isolation_level="AUTOCOMMIT")
        # The test database sits at head, so the columns exist before the test.
        was_applied = _exists(connection, "booking", "rebook_reminder")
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
    for statement in (
        "DROP INDEX IF EXISTS bookings.ix_booking_rebook_due",
        "ALTER TABLE bookings.booking DROP COLUMN IF EXISTS rebook_reminder",
        "ALTER TABLE bookings.service DROP CONSTRAINT IF EXISTS "
        "service_rebook_after_days_check",
        "ALTER TABLE bookings.service DROP COLUMN IF EXISTS rebook_after_days",
    ):
        connection.execute(text(statement))
    connection.commit()


def _exists(connection: Connection, table: str, column: str) -> bool:
    return bool(
        connection.execute(
            text(
                "SELECT 1 FROM information_schema.columns WHERE table_schema = "
                "'bookings' AND table_name = :table AND column_name = :column"
            ),
            {"table": table, "column": column},
        ).scalar()
    )


def _index(connection: Connection) -> str | None:
    return connection.execute(
        text(
            "SELECT indexdef FROM pg_indexes WHERE schemaname = 'bookings' "
            "AND indexname = 'ix_booking_rebook_due'"
        )
    ).scalar()


def test_upgrade_adds_both_columns_the_check_and_a_partial_index(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    assert _exists(connection, "service", "rebook_after_days")
    assert _exists(connection, "booking", "rebook_reminder")
    definition = _index(connection)
    assert definition is not None
    assert "WHERE rebook_reminder" in definition
    check = connection.execute(
        text(
            "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
            "WHERE conname = 'service_rebook_after_days_check'"
        )
    ).scalar()
    assert check is not None
    assert "365" in check


def test_downgrade_removes_only_what_it_added(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    _run(connection, migration.downgrade)
    assert not _exists(connection, "service", "rebook_after_days")
    assert not _exists(connection, "booking", "rebook_reminder")
    assert _index(connection) is None
    assert _exists(connection, "booking", "price_varies")
