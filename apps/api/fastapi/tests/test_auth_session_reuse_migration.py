"""Rehearse the rotated-session migration (authsessionreuse20261130, issue #2193).

Adds ``session.replaced_by_id``: a nullable self-reference that ``rotate_session``
sets on the old row, with ON DELETE SET NULL and an index. The foreign key is added
NOT VALID and validated in an ``autocommit_block``, and the index is built
CONCURRENTLY, so both commit outside the transaction that adds the column. Because of
that the rehearsal cannot sit in one rolled-back transaction: like
``tests/bookings/test_reminder_lead_hours_migration.py`` it uses an autocommit
connection, runs each step as ``alembic/env.py`` does, and restores the test database
to head afterwards. The single-head guard is tests/test_main_migration_head.py.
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

REVISION = "authsessionreuse20261130"
PARENT = "bookingexternalinvalid20261201"
COLUMN = "replaced_by_id"
CONSTRAINT = "session_replaced_by_id_fkey"
INDEX = "session_replaced_by_id_idx"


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
    # Dropping the column also drops its index and constraint.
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


def _constraint(connection: Connection) -> tuple[str, str, bool] | None:
    """(definition, ON DELETE action code, validated) of the self-reference, or None."""
    row = connection.execute(
        text(
            "SELECT pg_get_constraintdef(c.oid), c.confdeltype, c.convalidated "
            "FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid "
            "WHERE t.relname = 'session' AND c.conname = :name"
        ),
        {"name": CONSTRAINT},
    ).one_or_none()
    return None if row is None else (row[0], row[1], row[2])


def _index_exists(connection: Connection) -> bool:
    return (
        connection.execute(
            text(
                "SELECT 1 FROM pg_indexes "
                "WHERE schemaname = 'public' AND indexname = :name"
            ),
            {"name": INDEX},
        ).scalar()
        is not None
    )


def test_the_revision_is_in_the_chain() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    chain = {
        rev.revision for rev in script.iterate_revisions(script.get_heads(), "base")
    }
    assert REVISION in chain
    assert _target().down_revision == PARENT


def test_upgrade_adds_a_validated_self_reference_with_an_index(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    assert COLUMN not in _session_columns(connection)
    _run(connection, migration.upgrade)

    assert COLUMN in _session_columns(connection)
    constraint = _constraint(connection)
    assert constraint is not None
    definition, on_delete, validated = constraint
    assert "REFERENCES session(id)" in definition
    assert on_delete == "n", "ON DELETE SET NULL"
    assert validated is True
    assert _index_exists(connection)


def test_a_rerun_after_a_failed_validation_completes(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    # A deploy that failed on VALIDATE (its lock timeout) leaves the column and the
    # NOT VALID constraint committed, with the revision unstamped. The next deploy
    # runs upgrade() again; it must skip what exists and finish the job.
    connection, migration = before_migration
    connection.execute(text(f'ALTER TABLE "session" ADD COLUMN {COLUMN} uuid'))
    connection.execute(
        text(
            f'ALTER TABLE "session" ADD CONSTRAINT {CONSTRAINT} FOREIGN KEY ({COLUMN}) '
            'REFERENCES "session" (id) ON DELETE SET NULL NOT VALID'
        )
    )
    connection.commit()
    partial = _constraint(connection)
    assert partial is not None
    assert partial[2] is False

    _run(connection, migration.upgrade)
    constraint = _constraint(connection)
    assert constraint is not None
    assert constraint[2] is True
    assert _index_exists(connection)

    # Running it once more is also harmless.
    _run(connection, migration.upgrade)
    assert COLUMN in _session_columns(connection)


def test_the_validation_runs_after_the_add_has_committed() -> None:
    # VALIDATE sits in autocommit_block, which commits the ADD first, so the scan
    # never holds the lock the ALTER TABLE takes.
    source = _target().module.__file__
    assert source is not None
    with open(source, encoding="utf-8") as handle:
        upgrade = (
            handle.read().split("def upgrade()", 1)[1].split("def downgrade()", 1)[0]
        )
    block = upgrade.index("autocommit_block()")
    assert upgrade.index("NOT VALID") < block < upgrade.index("VALIDATE CONSTRAINT")


def test_the_index_is_built_concurrently(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    definition = connection.execute(
        text("SELECT indexdef FROM pg_indexes WHERE indexname = :name"),
        {"name": INDEX},
    ).scalar()
    assert definition is not None
    assert "(replaced_by_id)" in definition


def test_downgrade_drops_only_what_it_added(
    before_migration: tuple[Connection, ModuleType],
) -> None:
    connection, migration = before_migration
    _run(connection, migration.upgrade)
    before = _session_columns(connection)
    _run(connection, migration.downgrade)
    after = _session_columns(connection)
    assert before - after == {COLUMN}
    assert {"session_token", "expires_at", "revoked_at", "user_id"} <= after
    assert _constraint(connection) is None
    assert not _index_exists(connection)
