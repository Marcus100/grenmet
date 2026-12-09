"""The passkeys migration: one head, downgrade then upgrade (ADR-0082, #3092)."""

import os

from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import text

from src.config import settings
from src.database import engine
from tests.database_target import require_owned_database

REVISION = "passkeys20261208"


def _columns(connection, table: str) -> set[str]:
    rows = connection.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_name = :table"
        ),
        {"table": table},
    )
    return {row[0] for row in rows}


async def test_one_head_and_the_migration_reverses_and_reapplies(db_async) -> None:
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    assert scripts.get_heads() == [REVISION]
    migration = scripts.get_revision(REVISION).module
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            context = MigrationContext.configure(connection)
            with Operations.context(context):
                migration.downgrade()
                assert not _columns(connection, "passkey_credential")
                assert "mfa_credential_id" not in _columns(connection, "session")
                migration.upgrade()
                assert "credential_id" in _columns(connection, "passkey_credential")
                assert {
                    "mfa_method",
                    "mfa_credential_id",
                    "step_up_credential_id",
                } <= _columns(connection, "session")
        finally:
            transaction.rollback()
