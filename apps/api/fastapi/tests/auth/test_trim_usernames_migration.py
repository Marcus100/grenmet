"""Rehearse the trimusernames20261205 migration in a rolled-back transaction (#2693).

The fixture commits ordinary accounts, then opens one connection whose transaction is
rolled back at the end. Inside it the revision's own downgrade removes the two CHECK
constraints (DDL is transactional in PostgreSQL), so the tests can write the names an
account from before #2680 could have, run the upgrade and look at the result.
"""

import os
import sys
import uuid
from collections.abc import AsyncIterator
from datetime import datetime, timedelta
from types import ModuleType
from typing import NamedTuple

import pytest
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import CheckConstraint, Connection, Table, insert, select, text, update
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import models, placeholders
from src.auth.models import HeldUsername, User, UsernameRename
from src.config import settings
from src.database import engine
from src.utils.datetime import utc_now
from tests.database_target import require_owned_database
from tests.factories import make_user

REVISION = "trimusernames20261205"
ACCOUNTS = 17
NO_BREAK_SPACE = chr(0xA0)
IDEOGRAPHIC_SPACE = chr(0x3000)
COUNT_COLUMNS = (
    "accounts_trimmed",
    "accounts_given_a_suffix",
    "placeholders_with_outer_whitespace",
    "held_names_with_outer_whitespace",
    "held_names_removed_as_duplicates",
)


def _migration() -> ModuleType:
    scripts = ScriptDirectory.from_config(Config("alembic.ini"))
    revision = scripts.get_revision(REVISION)
    assert revision is not None
    return revision.module


class Rehearsal(NamedTuple):
    connection: Connection
    migration: ModuleType
    ids: list[uuid.UUID]


@pytest.fixture
async def rehearsal(db_async: AsyncSession) -> AsyncIterator[Rehearsal]:
    ids = [(await make_user(db_async)).id for _ in range(ACCOUNTS)]
    await db_async.rollback()
    require_owned_database(settings.POSTGRES_DB, os.environ)
    migration = _migration()
    with engine.connect() as connection:
        transaction = connection.begin()
        try:
            connection.execute(text("SET LOCAL lock_timeout = '5s'"))
            connection.execute(text("SET LOCAL statement_timeout = '30s'"))
            context = MigrationContext.configure(connection)
            with Operations.context(context):
                # Back to the schema before this revision: no CHECK constraints.
                migration.downgrade()
                yield Rehearsal(connection, migration, ids)
        finally:
            transaction.rollback()


def _name(
    connection: Connection,
    user_id: uuid.UUID,
    name: str,
    *,
    days_old: int = 1,
    chosen: bool = False,
) -> None:
    """Give a committed account the name and age of a legacy row."""
    now = utc_now()
    connection.execute(
        update(User)
        .where(User.id == user_id)
        .values(
            username=name,
            created_at=now - timedelta(days=days_old),
            username_chosen_at=now if chosen else None,
        )
    )


def _hold(connection: Connection, name: str, user_id: uuid.UUID, days: int) -> None:
    now = utc_now()
    connection.execute(
        insert(HeldUsername).values(
            id=uuid.uuid4(),
            username_lower=name,
            user_id=user_id,
            held_until=now + timedelta(days=days),
            created_at=now,
        )
    )


def _names(connection: Connection, ids: list[uuid.UUID]) -> dict[uuid.UUID, str]:
    rows = connection.execute(select(User.id, User.username).where(User.id.in_(ids)))
    return {row.id: row.username for row in rows}


def _renames(connection: Connection) -> dict[uuid.UUID, tuple[str, str]]:
    rows = connection.execute(
        select(
            UsernameRename.user_id,
            UsernameRename.original_username,
            UsernameRename.renamed_to,
        )
    )
    return {row.user_id: (row.original_username, row.renamed_to) for row in rows}


def _held(connection: Connection) -> set[tuple[str, uuid.UUID]]:
    rows = connection.execute(select(HeldUsername.username_lower, HeldUsername.user_id))
    return {(row.username_lower, row.user_id) for row in rows}


def _count(run: Rehearsal) -> dict[str, int]:
    row = run.connection.execute(run.migration.COUNT).one()
    return dict(zip(COUNT_COLUMNS, row, strict=True))


def _using(connection: Connection, names: list[str]) -> int:
    """How many accounts the availability check finds for these candidates: it
    compares ``lower(username)`` with the trimmed, lower-cased candidate."""
    found = connection.scalar(
        text('SELECT count(*) FROM "user" WHERE lower(username) = ANY(:names)'),
        {"names": names},
    )
    assert found is not None
    return int(found)


def _suffix(user_id: uuid.UUID) -> str:
    return user_id.hex[:8]


# The whitespace list ---------------------------------------------------------------


@pytest.mark.usefixtures("test_database")
def test_the_whitespace_list_is_what_python_strips() -> None:
    migration = _migration()
    with engine.connect() as connection:
        listed = connection.scalar(select(migration.SPACES))
    stripped = {chr(code) for code in range(sys.maxunicode + 1) if chr(code).isspace()}

    assert listed is not None
    assert len(listed) == len(set(listed))
    assert set(listed) == stripped
    assert all(f"{char}a{char}".strip() == "a" for char in stripped)
    # More than the one character a bare btrim() removes.
    assert {"\t", "\n", " ", NO_BREAK_SPACE, IDEOGRAPHIC_SPACE} <= stripped
    assert models.USERNAME_WHITESPACE == migration.WHITESPACE


def test_the_models_declare_the_same_checks() -> None:
    migration = _migration()

    def checks(table: Table) -> set[str]:
        return {
            str(constraint.sqltext)
            for constraint in table.constraints
            if isinstance(constraint, CheckConstraint)
        }

    user_table, held_table = User.__table__, HeldUsername.__table__
    assert isinstance(user_table, Table)
    assert isinstance(held_table, Table)
    assert f"username = btrim(username, {migration.WHITESPACE})" in checks(user_table)
    assert f"username_lower = btrim(username_lower, {migration.WHITESPACE})" in (
        checks(held_table)
    )


@pytest.mark.usefixtures("test_database")
def test_the_migrated_database_has_both_checks_validated() -> None:
    migration = _migration()
    with engine.connect() as connection:
        rows = connection.execute(
            text(
                "SELECT conname, convalidated FROM pg_constraint "
                "WHERE conname = ANY(:names)"
            ),
            {"names": [migration.USER_CHECK, migration.HELD_CHECK]},
        ).all()

    assert sorted(rows) == [(migration.HELD_CHECK, True), (migration.USER_CHECK, True)]


# Accounts --------------------------------------------------------------------------


def test_names_are_trimmed_and_a_clash_keeps_the_older_account(
    rehearsal: Rehearsal,
) -> None:
    connection, migration, ids = rehearsal
    (
        lead,
        trail,
        wide,
        capital_older,
        spaced_newer,
        spaced_older,
        chosen_newer,
        blank,
        deleted,
        clean,
        inner,
        renamed_before,
        first_of_three,
        second_of_three,
        third_of_three,
        tie_a,
        tie_b,
    ) = ids
    placeholder = placeholders.placeholder_username(
        placeholders.new_placeholder_token()
    )
    _name(connection, lead, " bob")
    _name(connection, trail, "carol \t")
    _name(connection, wide, f"{IDEOGRAPHIC_SPACE}dora{NO_BREAK_SPACE}")
    # A clash where the older account needs no change.
    _name(connection, capital_older, "Alice", days_old=5)
    _name(connection, spaced_newer, "alice ", days_old=4)
    # A clash where the older account is the untrimmed one, and the newer account
    # chose the look-alike on purpose.
    _name(connection, spaced_older, " Erin ", days_old=5)
    _name(connection, chosen_newer, "erin", days_old=1, chosen=True)
    _name(connection, blank, "   ")
    _name(connection, deleted, placeholder)
    _name(connection, clean, "frank", chosen=True)
    _name(connection, inner, "gary  smith")
    # An account #2680 renamed for a case clash, whose name starts with a space.
    _name(connection, renamed_before, " Hal_1a2b3c4d")
    connection.execute(
        insert(UsernameRename).values(
            user_id=renamed_before,
            original_username=" Hal",
            renamed_to=" Hal_1a2b3c4d",
            created_at=datetime(2026, 12, 4),
        )
    )
    _name(connection, first_of_three, " zed", days_old=9)
    _name(connection, second_of_three, "zed ", days_old=8)
    _name(connection, third_of_three, "ZED", days_old=7)
    # The same age: the lower id keeps the name.
    tie_keeper, tie_loser = sorted([tie_a, tie_b])
    same_moment = datetime(2026, 1, 1)
    for user_id, name in ((tie_keeper, "tie "), (tie_loser, " tie")):
        connection.execute(
            update(User)
            .where(User.id == user_id)
            .values(username=name, created_at=same_moment)
        )
    before = _names(connection, ids)
    # The fault: the availability check does not see these accounts.
    assert _using(connection, ["bob", "carol", "dora", "erin", "zed", "tie"]) == 2
    assert _count(rehearsal) == {
        "accounts_trimmed": 7,
        "accounts_given_a_suffix": 6,
        "placeholders_with_outer_whitespace": 0,
        "held_names_with_outer_whitespace": 0,
        "held_names_removed_as_duplicates": 0,
    }

    migration.upgrade()

    expected = {
        lead: "bob",
        trail: "carol",
        wide: "dora",
        capital_older: "Alice",
        spaced_newer: f"alice_{_suffix(spaced_newer)}",
        spaced_older: "Erin",
        chosen_newer: f"erin_{_suffix(chosen_newer)}",
        blank: f"member_{_suffix(blank)}",
        deleted: placeholder,
        clean: "frank",
        inner: "gary  smith",
        renamed_before: "Hal_1a2b3c4d",
        first_of_three: "zed",
        second_of_three: f"zed_{_suffix(second_of_three)}",
        third_of_three: f"ZED_{_suffix(third_of_three)}",
        tie_keeper: "tie",
        tie_loser: f"tie_{_suffix(tie_loser)}",
    }
    assert _names(connection, ids) == expected
    everyone = connection.scalars(select(User.username)).all()
    assert all(name == name.strip() for name in everyone)
    assert _using(connection, ["bob", "carol", "dora", "erin", "zed", "tie"]) == 6
    # One log row per changed account, and none for an account left alone.
    changed = {user_id for user_id in ids if before[user_id] != expected[user_id]}
    assert changed == set(ids) - {capital_older, deleted, clean, inner}
    assert _renames(connection) == {
        user_id: (
            " Hal" if user_id == renamed_before else before[user_id],
            expected[user_id],
        )
        for user_id in changed
    }
    # A suffixed account is "not yet chosen"; nobody else's choice is touched.
    chosen = {
        row.id: row.username_chosen_at
        for row in connection.execute(
            select(User.id, User.username_chosen_at).where(User.id.in_(ids))
        )
    }
    assert chosen[chosen_newer] is None
    assert chosen[clean] is not None
    assert _count(rehearsal) == dict.fromkeys(COUNT_COLUMNS, 0)


def test_the_count_runs_as_plain_sql_and_names_nobody(rehearsal: Rehearsal) -> None:
    connection, migration, ids = rehearsal
    _name(connection, ids[0], " bob")
    _name(connection, ids[1], "Alice", days_old=5)
    _name(connection, ids[2], "alice ", days_old=4)
    _hold(connection, "ivy ", ids[3], days=10)
    statement = str(
        migration.COUNT.compile(
            dialect=postgresql.dialect(), compile_kwargs={"literal_binds": True}
        )
    )

    # What the owner pastes into psql: no parameters, one row of numbers.
    rows = connection.exec_driver_sql(statement).all()

    assert rows == [(1, 1, 0, 1, 0)]
    assert "%" not in statement
    assert all(ord(char) < 128 for char in statement)
    for word in ("INSERT", "UPDATE", "DELETE", "ALTER", "LOCK"):
        assert word not in statement.upper().split()


def test_a_placeholder_with_outer_whitespace_stops_the_upgrade(
    rehearsal: Rehearsal,
) -> None:
    connection, migration, ids = rehearsal
    odd = " Deleted-0123456789abcdef "
    assert placeholders.is_placeholder_username(odd)
    _name(connection, ids[0], odd)
    _name(connection, ids[1], " bob")
    assert _count(rehearsal)["placeholders_with_outer_whitespace"] == 1

    with pytest.raises(IntegrityError), connection.begin_nested():
        migration.upgrade()

    # Nothing was changed: the placeholder form is never written.
    assert _names(connection, ids[:2]) == {ids[0]: odd, ids[1]: " bob"}
    assert _renames(connection) == {}


# Held names ------------------------------------------------------------------------


def test_held_names_are_trimmed_and_duplicates_keep_the_longest_hold(
    rehearsal: Rehearsal,
) -> None:
    connection, migration, ids = rehearsal
    first, second = ids[0], ids[1]
    _hold(connection, "ivy ", first, days=10)
    _hold(connection, "ivy", second, days=50)
    _hold(connection, "  jo", first, days=5)
    _hold(connection, "kim", second, days=5)
    # A live hold beats one that ran out, whichever is trimmed.
    _hold(connection, f"lee{NO_BREAK_SPACE}", first, days=5)
    _hold(connection, "lee", second, days=-1)
    counted = _count(rehearsal)
    assert counted["held_names_with_outer_whitespace"] == 3
    assert counted["held_names_removed_as_duplicates"] == 2

    migration.upgrade()

    assert _held(connection) == {
        ("ivy", second),
        ("jo", first),
        ("kim", second),
        ("lee", first),
    }


# The constraints -------------------------------------------------------------------


def test_the_database_refuses_outer_whitespace_after_the_upgrade(
    rehearsal: Rehearsal,
) -> None:
    connection, migration, ids = rehearsal
    user_id = ids[0]
    untrimmed = [
        "alice ",
        " alice",
        "alice\t",
        "\nalice",
        f"alice{NO_BREAK_SPACE}",
        f"{IDEOGRAPHIC_SPACE}alice",
    ]
    # Before this revision the database took every one of them.
    for name in untrimmed:
        with connection.begin_nested() as savepoint:
            _name(connection, user_id, name)
            _hold(connection, name, user_id, days=1)
            savepoint.rollback()

    migration.upgrade()

    for name in untrimmed:
        with (
            pytest.raises(IntegrityError, match=migration.USER_CHECK),
            connection.begin_nested(),
        ):
            _name(connection, user_id, name)
        with (
            pytest.raises(IntegrityError, match=migration.HELD_CHECK),
            connection.begin_nested(),
        ):
            _hold(connection, name, user_id, days=1)
    # Whitespace inside a name is not this constraint's business.
    _name(connection, user_id, "al ice")
    _hold(connection, "al ice", user_id, days=1)


# Downgrade -------------------------------------------------------------------------


def test_downgrade_keeps_the_trimmed_names_and_a_second_upgrade_changes_nothing(
    rehearsal: Rehearsal,
) -> None:
    connection, migration, ids = rehearsal
    older, newer, lone = ids[0], ids[1], ids[2]
    _name(connection, older, "Alice", days_old=5)
    _name(connection, newer, "alice ", days_old=4)
    _name(connection, lone, " bob")
    _hold(connection, "ivy ", lone, days=10)
    migration.upgrade()
    after = _names(connection, ids)
    logged = _renames(connection)
    held = _held(connection)
    assert after[newer] == f"alice_{_suffix(newer)}"
    assert after[lone] == "bob"

    migration.downgrade()

    # The trim is not reversed: names, suffixes, log rows and held names all stay.
    assert _names(connection, ids) == after
    assert _renames(connection) == logged
    assert _held(connection) == held
    # Only the constraints went.
    with connection.begin_nested() as savepoint:
        _name(connection, ids[3], "carol ")
        savepoint.rollback()

    migration.upgrade()

    assert _names(connection, ids) == after
    assert _renames(connection) == logged
    assert _held(connection) == held
    with pytest.raises(IntegrityError), connection.begin_nested():
        _name(connection, ids[3], "carol ")
