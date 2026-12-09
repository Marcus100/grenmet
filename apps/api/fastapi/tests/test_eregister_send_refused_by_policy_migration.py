"""Rehearse eregsendpolicy20261208 on existing rows in a rolled-back transaction (#3030)."""

import json
import os
import uuid

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import text

from src.config import settings
from src.database import engine
from tests.database_target import require_owned_database

REVISION = "eregsendpolicy20261208"


@pytest.fixture
async def rehearsal(db_async):
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    migration = scripts.get_revision(REVISION).module
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            connection.execute(text("SET LOCAL statement_timeout = '30s'"))
            context = MigrationContext.configure(connection)
            with Operations.context(context):
                yield connection, migration
        finally:
            transaction.rollback()


def _insert(connection, status: str, detail: dict) -> str:
    row_id = str(uuid.uuid4())
    connection.execute(
        text(
            "INSERT INTO eregister_send (id, observation_id, station_id, observed_at, "
            "target, status, detail, attempts, created_at, updated_at) VALUES "
            "(:id, gen_random_uuid(), '78958', now(), 'wis2', :status, "
            "CAST(:detail AS json), 0, now(), now())"
        ),
        {"id": row_id, "status": status, "detail": json.dumps(detail)},
    )
    return row_id


def test_backfill_marks_only_policy_refusals(rehearsal) -> None:
    connection, migration = rehearsal
    # Put the table back as it was before this revision, then add old rows.
    connection.execute(text("ALTER TABLE eregister_send DROP COLUMN refused_by_policy"))
    by_policy = _insert(connection, "failed", {"refused": True, "policy": True})
    fault = _insert(connection, "failed", {"refused": True, "policy": False})
    plain = _insert(connection, "failed", {})
    queued = _insert(connection, "queued", {"policy": True})

    migration.upgrade()

    rows = dict(
        connection.execute(
            text("SELECT id::text, refused_by_policy FROM eregister_send")
        ).all()
    )
    assert rows[by_policy] is True
    assert rows[fault] is False
    assert rows[plain] is False
    assert rows[queued] is False
