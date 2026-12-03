"""Rehearse the Babydoll public-site URL data migration (ops #2034) in a rolled-back transaction.

The database is already at head, so the revision is run directly against three
states of the ``babydoll`` row: the old host, the new host and no row at all.
"""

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

REVISION = "babydollsiteurl20261203"
OLD_SITE_URL = "https://babydoll.barrels.gd"
NEW_SITE_URL = "https://babydollbeautybar.com"
ORGANISATION_ID = "org_babydoll2034"
CUSTOM_SITE_URL = "https://example.invalid/hand-set"


@pytest.fixture
async def migration_connection(db_async):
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
            connection.execute(
                text(
                    "INSERT INTO org.organisation (id, slug, name, kind, status, "
                    "created_at, updated_at) VALUES (:id, 'babydoll-2034-test', "
                    "'Babydoll test', 'business', 'active', now(), now()) "
                    "ON CONFLICT (id) DO NOTHING"
                ),
                {"id": ORGANISATION_ID},
            )
            connection.execute(
                text("DELETE FROM org.public_site WHERE key = 'babydoll'")
            )
            context = MigrationContext.configure(connection)
            with Operations.context(context):
                yield connection, target.module
        finally:
            transaction.rollback()


def _insert_site(connection, site_url: str | None) -> None:
    connection.execute(
        text(
            "INSERT INTO org.public_site (id, organisation_id, key, name, site_url, "
            "accepts_contact, accepts_subscriptions, turnstile_mode, created_at, "
            "updated_at) VALUES ('site_babydoll2034', :org, 'babydoll', "
            "'Babydoll Beauty Bar', :site_url, false, false, 'inherit', "
            "now(), now())"
        ),
        {"org": ORGANISATION_ID, "site_url": site_url},
    )


def _site_url(connection) -> str | None:
    rows = connection.execute(
        text("SELECT site_url FROM org.public_site WHERE key = 'babydoll'")
    ).all()
    assert len(rows) <= 1
    return rows[0][0] if rows else None


def test_upgrade_moves_the_old_host_to_the_live_address(migration_connection):
    connection, migration = migration_connection
    _insert_site(connection, OLD_SITE_URL)

    migration.upgrade()

    assert _site_url(connection) == NEW_SITE_URL


def test_upgrade_leaves_a_row_already_on_the_new_host_alone(migration_connection):
    connection, migration = migration_connection
    _insert_site(connection, NEW_SITE_URL)
    before = connection.execute(
        text("SELECT updated_at FROM org.public_site WHERE key = 'babydoll'")
    ).scalar_one()

    migration.upgrade()

    assert _site_url(connection) == NEW_SITE_URL
    after = connection.execute(
        text("SELECT updated_at FROM org.public_site WHERE key = 'babydoll'")
    ).scalar_one()
    assert after == before


def test_upgrade_leaves_a_hand_set_address_alone(migration_connection):
    connection, migration = migration_connection
    _insert_site(connection, CUSTOM_SITE_URL)

    migration.upgrade()

    assert _site_url(connection) == CUSTOM_SITE_URL


def test_upgrade_is_a_no_op_without_a_babydoll_row(migration_connection):
    connection, migration = migration_connection

    migration.upgrade()

    assert _site_url(connection) is None


def test_upgrade_is_idempotent(migration_connection):
    connection, migration = migration_connection
    _insert_site(connection, OLD_SITE_URL)

    migration.upgrade()
    migration.upgrade()

    assert _site_url(connection) == NEW_SITE_URL


def test_downgrade_restores_the_old_host_only_while_the_new_one_is_present(
    migration_connection,
):
    connection, migration = migration_connection
    _insert_site(connection, NEW_SITE_URL)

    migration.downgrade()

    assert _site_url(connection) == OLD_SITE_URL


def test_downgrade_leaves_a_hand_set_address_alone(migration_connection):
    connection, migration = migration_connection
    _insert_site(connection, CUSTOM_SITE_URL)

    migration.downgrade()

    assert _site_url(connection) == CUSTOM_SITE_URL


def test_downgrade_is_a_no_op_without_a_babydoll_row(migration_connection):
    connection, migration = migration_connection

    migration.downgrade()

    assert _site_url(connection) is None
