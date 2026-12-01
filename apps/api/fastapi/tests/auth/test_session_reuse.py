"""Replaying a rotated session secret ends the session that replaced it (issue #2193).

Rotation (``POST /auth/sessions/refresh``) revokes the old row and points its
``replaced_by_id`` at the new one. A replay of the old secret is an ordinary 401
inside ``SESSION_REUSE_GRACE_SECONDS`` (two tabs, a lost response). After the grace
window it is treated as a stolen secret: the live end of the chain is revoked, its
access tokens stop working, and a ``session_reuse_detected`` audit row is written.
A session ended by sign-out has no successor and keeps the plain 401.
"""

import asyncio
import dataclasses
from datetime import timedelta

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import AuditEntry
from src.auth import apps, sessions
from src.auth.config import auth_settings
from src.auth.models import Role, User, UserRoleLink
from src.auth.models import Session as LoginSession
from src.auth.permissions import seed_permissions_and_roles_async
from src.database import async_session_factory
from src.utils.datetime import utc_now
from tests.factories import make_user

API = "/api/v1/auth"
REFRESH = f"{API}/sessions/refresh"
ACCESS = f"{API}/sessions/access-token"
LOGOUT = f"{API}/sessions/logout"
ME = f"{API}/users/me"
REUSE_AUDIT = "session_reuse_detected"
CAP_HOURS = 12
AGENT = {"User-Agent": "session-reuse-test-agent/1.0"}


@pytest.fixture
def clock(monkeypatch):
    """Session times read from one settable clock, starting at the real time now."""
    now = {"at": utc_now()}
    monkeypatch.setattr(sessions, "utc_now", lambda: now["at"])
    return now


def advance(clock, **delta) -> None:
    clock["at"] = clock["at"] + timedelta(**delta)


@pytest.fixture
def events_cap(monkeypatch):
    """Give the events app a session cap for one test, through a test-only copy."""
    original = apps._apps

    def capped():
        registry = original()
        registry["events"] = dataclasses.replace(
            registry["events"], max_session_hours=CAP_HOURS
        )
        return registry

    monkeypatch.setattr(apps, "_apps", capped)


async def start_session(db: AsyncSession, user) -> str:
    """A session the person holds on one device, created the way sign-in does."""
    _, secret = await sessions.create_session(session=db, user=user)
    return secret


async def stored(db: AsyncSession, secret: str) -> LoginSession:
    row = await sessions.get_session_by_secret(session=db, session_secret=secret)
    assert row is not None
    await db.refresh(row)
    return row


async def reuse_rows(db: AsyncSession, user_id) -> list[AuditEntry]:
    result = await db.execute(
        select(AuditEntry).where(
            AuditEntry.record_type == REUSE_AUDIT,
            AuditEntry.entity_id == str(user_id),
        )
    )
    return list(result.scalars().all())


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def refresh(client: httpx.AsyncClient, secret: str) -> httpx.Response:
    return await client.post(REFRESH, json={"session_token": secret}, headers=AGENT)


# --- Settings -----------------------------------------------------------------------


def test_the_grace_window_defaults_to_thirty_seconds():
    assert auth_settings.SESSION_REUSE_GRACE_SECONDS == 30


# --- Replay after the grace window ---------------------------------------------------


async def test_real_users_replay_after_the_grace_window_ends_the_thieves_session(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    old = await start_session(db_async, user)

    # The thief refreshes first and holds a working successor.
    thief = await refresh(async_client, old)
    assert thief.status_code == 200, thief.text
    thief_secret = thief.json()["session_token"]
    thief_access = thief.json()["access_token"]
    assert (await async_client.get(ME, headers=bearer(thief_access))).status_code == 200

    # The real person's app replays the secret it still holds, after the window.
    advance(clock, seconds=31)
    replay = await refresh(async_client, old)
    assert replay.status_code == 401

    successor = await stored(db_async, thief_secret)
    assert successor.revoked_at is not None
    assert (await async_client.get(ME, headers=bearer(thief_access))).status_code == 401
    refused = await async_client.post(ACCESS, json={"session_token": thief_secret})
    assert refused.status_code == 401

    rows = await reuse_rows(db_async, user.id)
    assert len(rows) == 1


async def test_a_replay_inside_the_grace_window_changes_nothing(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    old = await start_session(db_async, user)
    rotated = await refresh(async_client, old)
    assert rotated.status_code == 200, rotated.text
    successor_secret = rotated.json()["session_token"]

    advance(clock, seconds=10)
    replay = await refresh(async_client, old)

    assert replay.status_code == 401
    assert (await stored(db_async, successor_secret)).revoked_at is None
    assert await reuse_rows(db_async, user.id) == []
    still_live = await refresh(async_client, successor_secret)
    assert still_live.status_code == 200, still_live.text


async def test_a_replay_follows_the_chain_to_its_live_end(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    first = await start_session(db_async, user)
    second = (await refresh(async_client, first)).json()["session_token"]
    advance(clock, seconds=5)
    third = (await refresh(async_client, second)).json()["session_token"]

    advance(clock, seconds=120)
    replay = await refresh(async_client, first)

    assert replay.status_code == 401
    assert (await stored(db_async, third)).revoked_at is not None
    assert await reuse_rows(db_async, user.id)


async def test_the_audit_row_names_users_and_sessions_and_nothing_personal(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    old = await start_session(db_async, user)
    await refresh(async_client, old)
    advance(clock, seconds=60)
    await refresh(async_client, old)

    (row,) = await reuse_rows(db_async, user.id)
    assert row.entity_id == str(user.id)
    dumped = repr(row.changes)
    assert "test-agent" not in dumped
    assert "127.0.0.1" not in dumped
    assert user.email not in dumped


# --- Concurrency -----------------------------------------------------------------------


async def test_two_concurrent_refreshes_of_one_secret_make_one_successor(
    async_client, db_async
):
    """End to end: two refreshes race and one successor results.

    Note: rotate_session takes the user row lock first, so this passes even without
    the old-row lock. The lock itself is isolated by
    test_rotation_waits_for_the_old_session_row_lock below."""
    user = await make_user(db_async)
    old = await start_session(db_async, user)

    first, second = await asyncio.gather(
        refresh(async_client, old), refresh(async_client, old)
    )

    assert sorted([first.status_code, second.status_code]) == [200, 401]
    old_row = await stored(db_async, old)
    # Exactly one successor exists for the user, and the old row points at it.
    successor_count = await db_async.scalar(
        select(func.count())
        .select_from(LoginSession)
        .where(LoginSession.user_id == user.id, LoginSession.id != old_row.id)
    )
    assert successor_count == 1
    assert old_row.replaced_by_id is not None
    live = await db_async.scalar(
        select(func.count())
        .select_from(LoginSession)
        .where(LoginSession.user_id == user.id, LoginSession.revoked_at.is_(None))
    )
    assert live == 1


# --- Sessions that were not rotated --------------------------------------------------


async def test_a_session_ended_by_sign_out_keeps_the_plain_401(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    signed_out = await start_session(db_async, user)
    other_device = await start_session(db_async, user)
    assert (
        await async_client.post(LOGOUT, json={"session_token": signed_out})
    ).status_code == 200

    advance(clock, seconds=120)
    replay = await refresh(async_client, signed_out)

    assert replay.status_code == 401
    assert (await stored(db_async, other_device)).revoked_at is None
    assert await reuse_rows(db_async, user.id) == []


@pytest.mark.usefixtures("roles", "events_cap")
async def test_an_app_capped_session_replayed_after_grace_ends_its_successor(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    role_id = await db_async.scalar(select(Role.id).where(Role.name == "events-member"))
    db_async.add(UserRoleLink(user_id=user.id, role_id=role_id))
    await db_async.commit()
    signed_in = clock["at"]
    _, old = await sessions.create_session(
        session=db_async,
        user=user,
        app_name="events",
        enforce_approval=False,
    )

    thief = await refresh(async_client, old)
    assert thief.status_code == 200, thief.text
    successor_secret = thief.json()["session_token"]
    successor = await stored(db_async, successor_secret)
    # Refreshing keeps the cap from the original sign-in (ADR-0061).
    assert successor.expires_at <= signed_in + timedelta(hours=CAP_HOURS)

    advance(clock, seconds=31)
    replay = await refresh(async_client, old)

    assert replay.status_code == 401
    assert (await stored(db_async, successor_secret)).revoked_at is not None
    assert await reuse_rows(db_async, user.id)


# --- Audit only when a live session is ended ------------------------------------------


async def test_a_second_replay_writes_no_second_audit_row(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    old = await start_session(db_async, user)
    assert (await refresh(async_client, old)).status_code == 200
    advance(clock, seconds=60)
    assert (await refresh(async_client, old)).status_code == 401
    advance(clock, seconds=60)
    assert (await refresh(async_client, old)).status_code == 401

    assert len(await reuse_rows(db_async, user.id)) == 1


async def test_a_replay_after_the_successor_was_signed_out_writes_nothing(
    async_client, db_async, clock
):
    user = await make_user(db_async)
    old = await start_session(db_async, user)
    successor = (await refresh(async_client, old)).json()["session_token"]
    logged_out = await async_client.post(LOGOUT, json={"session_token": successor})
    assert logged_out.status_code == 200

    advance(clock, seconds=60)
    replay = await refresh(async_client, old)

    assert replay.status_code == 401
    # The same answer as a plain revoked secret: nothing was live to end.
    plain = await refresh(async_client, successor)
    assert replay.json() == plain.json()
    assert await reuse_rows(db_async, user.id) == []


# --- The old-row lock, isolated -------------------------------------------------------


async def test_rotation_waits_for_the_old_session_row_lock(db_async):
    """Only the old session row is held here; the user row is free, so the wait can
    only come from rotate_session's own FOR UPDATE on the old row (#2193)."""
    user = await make_user(db_async)
    old = await start_session(db_async, user)
    old_id = (await stored(db_async, old)).id

    holder = async_session_factory()
    rotator = async_session_factory()
    try:
        await holder.execute(
            select(LoginSession.id).where(LoginSession.id == old_id).with_for_update()
        )
        current = await sessions.get_session_by_secret(
            session=rotator, session_secret=old
        )
        assert current is not None
        rotator_user = await rotator.get(User, user.id)
        assert rotator_user is not None
        task = asyncio.create_task(
            sessions.rotate_session(
                session=rotator, db_session=current, user=rotator_user
            )
        )
        await asyncio.sleep(0.5)
        assert not task.done(), "rotation must wait for the old row lock"

        await holder.rollback()
        new_session, _ = await asyncio.wait_for(task, timeout=10)
        assert new_session.id != old_id
        assert (await stored(db_async, old)).replaced_by_id == new_session.id
    finally:
        await holder.close()
        await rotator.close()


# --- Live end: long chains and races with rotation -----------------------------------


async def test_a_chain_longer_than_the_walk_limit_still_ends_its_live_end(
    async_client, db_async, clock, monkeypatch
):
    monkeypatch.setattr(sessions, "MAX_SESSION_CHAIN", 2)
    user = await make_user(db_async)
    old = await start_session(db_async, user)
    secret = old
    for _ in range(5):
        rotated = await refresh(async_client, secret)
        assert rotated.status_code == 200, rotated.text
        secret = rotated.json()["session_token"]

    advance(clock, seconds=60)
    replay = await refresh(async_client, old)

    assert replay.status_code == 401
    assert (await stored(db_async, secret)).revoked_at is not None
    assert len(await reuse_rows(db_async, user.id)) == 1


async def test_a_replay_that_races_a_rotation_of_the_leaf_revokes_the_new_session(
    db_async, clock
):
    """Holder rotates the leaf while the replay waits on its lock. The replay must
    re-check after the lock, follow to the new session and revoke that one."""
    user = await make_user(db_async)
    old = await start_session(db_async, user)
    old_row = await sessions.get_session_by_secret(session=db_async, session_secret=old)
    assert old_row is not None
    _, leaf_secret = await sessions.rotate_session(
        session=db_async, db_session=old_row, user=user
    )
    leaf_id = (await stored(db_async, leaf_secret)).id
    advance(clock, seconds=60)

    holder = async_session_factory()
    replayer = async_session_factory()
    try:
        await holder.execute(
            select(LoginSession.id).where(LoginSession.id == leaf_id).with_for_update()
        )
        replay_row = await sessions.get_session_by_secret(
            session=replayer, session_secret=old
        )
        assert replay_row is not None
        task = asyncio.create_task(
            sessions.end_reused_session_chain(session=replayer, db_session=replay_row)
        )
        await asyncio.sleep(0.5)
        assert not task.done(), "the replay must wait for the leaf lock"

        holder_user = await holder.get(User, user.id)
        assert holder_user is not None
        leaf = await holder.get(LoginSession, leaf_id)
        assert leaf is not None
        _, new_secret = await sessions.rotate_session(
            session=holder, db_session=leaf, user=holder_user
        )

        await asyncio.wait_for(task, timeout=10)

        assert (await stored(db_async, new_secret)).revoked_at is not None
        assert (await stored(db_async, leaf_secret)).revoked_at is not None
        assert len(await reuse_rows(db_async, user.id)) == 1
    finally:
        await holder.close()
        await replayer.close()


@pytest.fixture
async def roles(db_async):
    await seed_permissions_and_roles_async(db_async)
