"""Rehearse the "From" price migration (bookingpricevaries20261128) down and up inside a
rolled-back transaction: one not-null boolean defaulting to false on ``service`` and on
``booking``, and a downgrade that drops only those."""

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

REVISION = "bookingpricevaries20261128"
TABLES = ("service", "booking")


@pytest.fixture
async def rehearsal(db_async):
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    assert target.down_revision == "bookingeventreason20261127"
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            with Operations.context(MigrationContext.configure(connection)):
                yield connection, target.module
        finally:
            transaction.rollback()


def _columns(connection, table: str) -> dict[str, tuple[str, str | None]]:
    rows = connection.execute(
        text(
            "SELECT column_name, is_nullable, column_default FROM "
            "information_schema.columns WHERE table_schema = 'bookings' "
            "AND table_name = :table"
        ),
        {"table": table},
    ).all()
    return {name: (nullable, default) for name, nullable, default in rows}


def test_upgrade_adds_a_not_null_false_flag_to_both_tables(rehearsal):
    connection, migration = rehearsal
    migration.downgrade()
    for table in TABLES:
        assert "price_varies" not in _columns(connection, table)

    migration.upgrade()
    for table in TABLES:
        nullable, default = _columns(connection, table)["price_varies"]
        assert nullable == "NO"
        assert default == "false"


def test_downgrade_drops_only_what_it_added(rehearsal):
    connection, migration = rehearsal
    before = {table: set(_columns(connection, table)) for table in TABLES}
    migration.downgrade()
    for table in TABLES:
        assert before[table] - set(_columns(connection, table)) == {"price_varies"}
