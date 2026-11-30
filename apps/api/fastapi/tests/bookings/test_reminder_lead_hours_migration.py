"""Rehearse the reminder lead time migration (bookingreminderlead20261130, #1377).

One additive profile column with a server default of 24, so the previous release still
inserts profiles, and a check that allows only 2, 12, 24 and 48. The column and the
NOT VALID check commit before the check is validated in an ``autocommit_block``, so
the validation scan never runs under the ALTER TABLE's ACCESS EXCLUSIVE lock. Because
of that block the rehearsal cannot sit in one rolled-back transaction: like
``tests/bookings/test_rebook_reminders_migration.py`` it uses an autocommit
connection, runs each step as ``alembic/env.py`` does, and puts the schema back as the
test database had it. The single-head guard is tests/test_main_migration_head.py.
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

REVISION = "bookingreminderlead20261130"
PARENT = "bookingrefindexrepair20261129"
COLUMN = "reminder_lead_hours"
CHECK = "profile_reminder_lead_hours_check"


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
        was_applied = COLUMN in _profile_columns(connection)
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
        f"ALTER TABLE bookings.profile DROP CONSTRAINT IF EXISTS {CHECK}",
        f"ALTER TABLE bookings.profile DROP COLUMN IF EXISTS {COLUMN}",
    ):
        connection.execute(text(statement))
    connection.commit()


def _profile_columns(connection: Connection) -> set[str]:
    rows = connection.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'bookings' AND table_name = 'profile'"
        )
    )
    return {row[0] for row in rows}


def _check(connection: Connection) -> tuple[str, bool] | None:
    row = connection.execute(
        text(
            "SELECT pg_get_constraintdef(c.oid), c.convalidated FROM pg_constraint c "
            "JOIN pg_class t ON t.oid = c.conrelid "
            "JOIN pg_namespace n ON n.oid = t.relnamespace "
            "WHERE n.nspname = 'bookings' AND t.relname = 'profile' "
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


def test_upgrade_adds_the_column_with_default_24_and_a_validated_check(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    assert COLUMN not in _profile_columns(connection)
    _run(connection, migration.upgrade)
    assert COLUMN in _profile_columns(connection)
    default, nullable = connection.execute(
        text(
            "SELECT column_default, is_nullable FROM information_schema.columns "
            "WHERE table_schema = 'bookings' AND table_name = 'profile' "
            "AND column_name = :name"
        ),
        {"name": COLUMN},
    ).one()
    # The previous release inserts profiles without the column: 24 applies.
    assert "24" in default
    assert nullable == "NO"
    check = _check(connection)
    assert check is not None
    definition, validated = check
    assert validated is True
    for value in ("2", "12", "24", "48"):
        assert value in definition
    assert "36" not in definition


def test_a_rerun_after_a_failed_validation_completes(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    # A deploy that failed on VALIDATE (lock timeout) leaves the column and the
    # NOT VALID check committed, with the revision unstamped. The next deploy
    # runs upgrade() again; it must skip what exists and finish the validation.
    connection, migration = before_migration
    connection.execute(
        text(
            f"ALTER TABLE bookings.profile ADD COLUMN {COLUMN} integer "
            "NOT NULL DEFAULT 24"
        )
    )
    connection.execute(
        text(
            f"ALTER TABLE bookings.profile ADD CONSTRAINT {CHECK} "
            f"CHECK ({COLUMN} IN (2, 12, 24, 48)) NOT VALID"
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
    assert COLUMN in _profile_columns(connection)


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
    assert upgrade.index("NOT VALID") < block < upgrade.index("VALIDATE CONSTRAINT")


def test_downgrade_drops_only_what_it_added(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    before = _profile_columns(connection)
    _run(connection, migration.downgrade)
    after = _profile_columns(connection)
    assert before - after == {COLUMN}
    assert {"pending_expiry_hours", "max_open_per_customer"} <= after
    assert _check(connection) is None
