"""Rehearse the customer notes migration (bookingcustomernotes20261128) down and up inside
a rolled-back transaction: two nullable columns with no default on ``customer``, and a
downgrade that drops only those."""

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

REVISION = "bookingcustomernotes20261128"
NEW = {"staff_notes", "staff_notes_updated_at"}


@pytest.fixture
async def rehearsal(db_async):
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    assert target.down_revision == "bookingpricevaries20261128"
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


def test_upgrade_adds_two_nullable_columns_with_no_default(rehearsal):
    connection, migration = rehearsal
    migration.downgrade()
    assert not NEW & set(_columns(connection, "customer"))

    migration.upgrade()
    columns = _columns(connection, "customer")
    for name in NEW:
        assert columns[name] == ("YES", None)


def test_downgrade_drops_only_what_it_added(rehearsal):
    connection, migration = rehearsal
    before = set(_columns(connection, "customer"))
    migration.downgrade()
    assert before - set(_columns(connection, "customer")) == NEW
