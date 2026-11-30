"""Rehearse the external calendar invalid_events migration (bookingexternalinvalid20261201, #1977).

One additive column on ``bookings.external_calendar_feed`` with a server default of 0,
and a check that the count is never negative. The column and the NOT VALID check commit
before the check is validated in an ``autocommit_block``, so the validation scan never
runs under the ALTER TABLE's ACCESS EXCLUSIVE lock. Like the reminder-lead rehearsal it
uses an autocommit connection, runs each step as ``alembic/env.py`` does, and puts the
schema back as the test database had it. The single-head guard is
tests/test_main_migration_head.py.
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

REVISION = "bookingexternalinvalid20261201"
PARENT = "bookingwaitlist20261130"
TABLE = "external_calendar_feed"
COLUMN = "invalid_events"
CHECK = "external_calendar_feed_invalid_events_check"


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
        was_applied = COLUMN in _columns(connection)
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
        f"ALTER TABLE bookings.{TABLE} DROP CONSTRAINT IF EXISTS {CHECK}",
        f"ALTER TABLE bookings.{TABLE} DROP COLUMN IF EXISTS {COLUMN}",
    ):
        connection.execute(text(statement))
    connection.commit()


def _columns(connection: Connection) -> set[str]:
    rows = connection.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'bookings' AND table_name = :table"
        ),
        {"table": TABLE},
    )
    return {row[0] for row in rows}


def _check(connection: Connection) -> tuple[str, bool] | None:
    row = connection.execute(
        text(
            "SELECT pg_get_constraintdef(c.oid), c.convalidated FROM pg_constraint c "
            "WHERE c.conrelid = 'bookings.external_calendar_feed'::regclass "
            "AND c.conname = :name"
        ),
        {"name": CHECK},
    ).one_or_none()
    return None if row is None else (row[0], row[1])


def test_the_revision_is_in_the_chain() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    chain = {
        rev.revision for rev in script.iterate_revisions(script.get_heads(), "base")
    }
    assert REVISION in chain


def test_upgrade_adds_the_column_with_default_zero_and_a_validated_check(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    assert COLUMN not in _columns(connection)
    _run(connection, migration.upgrade)
    assert COLUMN in _columns(connection)
    default, nullable = connection.execute(
        text(
            "SELECT column_default, is_nullable FROM information_schema.columns "
            "WHERE table_schema = 'bookings' AND table_name = :table "
            "AND column_name = :name"
        ),
        {"table": TABLE, "name": COLUMN},
    ).one()
    # Existing feeds read as zero until their next successful read.
    assert "0" in default
    assert nullable == "NO"
    check = _check(connection)
    assert check is not None
    definition, validated = check
    assert "invalid_events >= 0" in definition
    assert validated is True


def test_a_rerun_after_a_partial_state_completes(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    # A deploy that failed part way leaves the column committed with the check
    # missing (or NOT VALID), and the revision unstamped. The next run must skip what
    # exists, add what is missing, and finish the validation.
    connection, migration = before_migration
    connection.execute(
        text(
            f"ALTER TABLE bookings.{TABLE} ADD COLUMN {COLUMN} integer "
            "NOT NULL DEFAULT 0"
        )
    )
    connection.commit()
    assert _check(connection) is None

    _run(connection, migration.upgrade)
    check = _check(connection)
    assert check is not None
    assert check[1] is True

    # A second partial state: the check exists but was never validated.
    connection.execute(text(f"ALTER TABLE bookings.{TABLE} DROP CONSTRAINT {CHECK}"))
    connection.execute(
        text(
            f"ALTER TABLE bookings.{TABLE} ADD CONSTRAINT {CHECK} "
            f"CHECK ({COLUMN} >= 0) NOT VALID"
        )
    )
    connection.commit()
    partial = _check(connection)
    assert partial is not None
    assert partial[1] is False

    _run(connection, migration.upgrade)
    check = _check(connection)
    assert check is not None
    assert check[1] is True
    # Running it once more is also harmless.
    _run(connection, migration.upgrade)
    assert COLUMN in _columns(connection)


def test_the_validation_runs_after_the_add_has_committed() -> None:
    # The VALIDATE sits in autocommit_block, which commits the ALTER TABLE first,
    # so the scan never holds the ACCESS EXCLUSIVE lock.
    source = _target().module.__file__
    assert source is not None
    upgrade = (
        Path(source)
        .read_text(encoding="utf-8")
        .split("def upgrade()", 1)[1]
        .split("def downgrade()", 1)[0]
    )
    block = upgrade.index("autocommit_block()")
    # The last VALIDATE is the one inside the block (the offline one comes first).
    assert upgrade.index("NOT VALID") < block < upgrade.rindex("VALIDATE CONSTRAINT")


def test_downgrade_drops_only_what_it_added(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    before = _columns(connection)
    _run(connection, migration.downgrade)
    after = _columns(connection)
    assert before - after == {COLUMN}
    assert {"recurring_skipped", "last_error", "stale_after_minutes"} <= after
    assert _check(connection) is None
