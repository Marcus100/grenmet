"""Rehearse the reminder lead time migration (bookingreminderlead20261130, #1377) up and
down inside a rolled-back transaction: one additive profile column with a server
default of 24 so the previous release still inserts profiles, a check that allows only
2, 12, 24 and 48, and a downgrade that drops only what it added. The single-head guard
is tests/test_main_migration_head.py."""

import os

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import text

from src.config import settings
from src.database import engine
from tests.database_target import require_owned_database

REVISION = "bookingreminderlead20261130"
COLUMN = "reminder_lead_hours"
CHECK = "profile_reminder_lead_hours_check"


@pytest.fixture
async def rehearsal(db_async):
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    assert target.down_revision == "eventsorglinks20261130"
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            with Operations.context(MigrationContext.configure(connection)):
                yield connection, target.module
        finally:
            transaction.rollback()


def _profile_columns(connection) -> set[str]:
    rows = connection.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'bookings' AND table_name = 'profile'"
        )
    )
    return {row[0] for row in rows}


def _checks(connection) -> set[str]:
    rows = connection.execute(
        text(
            "SELECT conname FROM pg_constraint c "
            "JOIN pg_class t ON t.oid = c.conrelid "
            "JOIN pg_namespace n ON n.oid = t.relnamespace "
            "WHERE n.nspname = 'bookings' AND t.relname = 'profile' AND c.contype = 'c'"
        )
    )
    return {row[0] for row in rows}


def test_the_revision_is_in_the_chain() -> None:
    script = ScriptDirectory.from_config(Config("alembic.ini"))
    chain = {
        rev.revision for rev in script.iterate_revisions(script.get_heads(), "base")
    }
    assert REVISION in chain


def test_upgrade_adds_the_column_with_default_24_and_a_validated_check(rehearsal):
    connection, migration = rehearsal
    migration.downgrade()
    assert COLUMN not in _profile_columns(connection)

    migration.upgrade()
    assert COLUMN in _profile_columns(connection)
    assert CHECK in _checks(connection)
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
    validated = connection.execute(
        text("SELECT convalidated FROM pg_constraint WHERE conname = :name"),
        {"name": CHECK},
    ).scalar_one()
    assert validated is True


def test_the_check_allows_only_the_four_choices(rehearsal):
    connection, _ = rehearsal
    definition = connection.execute(
        text(
            "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = :name"
        ),
        {"name": CHECK},
    ).scalar_one()
    for value in ("2", "12", "24", "48"):
        assert value in definition
    assert "36" not in definition


def test_downgrade_drops_only_what_it_added(rehearsal):
    connection, migration = rehearsal
    before = _profile_columns(connection)
    migration.downgrade()
    after = _profile_columns(connection)
    assert before - after == {COLUMN}
    assert {"pending_expiry_hours", "max_open_per_customer"} <= after
    assert CHECK not in _checks(connection)
