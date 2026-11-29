"""Rehearse the note history migration (bookingnoteversions20261129) down and up inside
a rolled-back transaction: the table appears with its index and goes on downgrade."""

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

REVISION = "bookingnoteversions20261129"


@pytest.fixture
async def rehearsal(db_async):
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    target = ScriptDirectory.from_config(Config("alembic.ini")).get_revision(REVISION)
    assert target is not None
    assert target.down_revision == "bookingcustomernotes20261128"
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            with Operations.context(MigrationContext.configure(connection)):
                yield connection, target.module
        finally:
            transaction.rollback()


def _exists(connection) -> bool:
    return bool(
        connection.execute(
            text("SELECT to_regclass('bookings.customer_note_version') IS NOT NULL")
        ).scalar()
    )


def _index(connection) -> bool:
    return bool(
        connection.execute(
            text("SELECT to_regclass('bookings.customer_note_version_customer_idx')")
        ).scalar()
    )


def test_downgrade_drops_the_table_and_upgrade_restores_it(rehearsal):
    connection, migration = rehearsal
    assert _exists(connection)
    migration.downgrade()
    assert not _exists(connection)
    migration.upgrade()
    assert _exists(connection)
    assert _index(connection)
