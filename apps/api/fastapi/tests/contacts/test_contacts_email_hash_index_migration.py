"""Rehearse the email_hash index migration inside a rolled-back transaction."""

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

REVISION = "contactemailhashidx20261202"


@pytest.fixture
async def at_head(db_async):
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    target = scripts.get_revision(REVISION)
    assert target is not None
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            connection.execute(text("SET LOCAL statement_timeout = '30s'"))
            context = MigrationContext.configure(connection)
            with Operations.context(context):
                yield connection, target.module
        finally:
            transaction.rollback()


def _index_exists(connection) -> bool:
    return bool(
        connection.execute(
            text(
                "SELECT 1 FROM pg_indexes WHERE schemaname = 'org' "
                "AND indexname = 'contact_email_hash_idx'"
            )
        ).scalar()
    )


def test_the_index_exists_and_downgrade_drops_it_outside_an_alembic_transaction(
    at_head,
):
    """Tests step revisions down by calling ``downgrade()`` directly, with no Alembic
    transaction, so the downgrade must not need ``autocommit_block``. It is also
    safe to run twice."""
    connection, migration = at_head
    assert _index_exists(connection)

    migration.downgrade()
    assert not _index_exists(connection)
    migration.downgrade()
    assert not _index_exists(connection)
