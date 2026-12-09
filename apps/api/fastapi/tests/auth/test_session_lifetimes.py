"""Absolute lifetime and idle timeout for every session class (#2915).

Privileged sessions (staff-scope apps) last 12 hours with a 30-minute idle timeout;
ordinary sessions (account, self-service apps) 30 days with a 14-day idle timeout.
Refreshing never extends the absolute lifetime, the idle clock is server-side, and an
ended session is refused with a stable ``code``.
"""

from datetime import timedelta

import pytest
from pydantic import SecretStr, ValidationError

from src.auth import service, session_policy, sessions
from src.auth.config import AuthConfig, auth_settings
from src.auth.models import Session as LoginSession
from src.dependencies import require_live_token_session
from src.exceptions import AuthenticationError
from src.utils.datetime import utc_now
from tests.factories import make_user

REFRESH = "/api/v1/auth/sessions/refresh"
EXCHANGE = "/api/v1/auth/sessions/access-token"
STAFF_APP = "gaa-admin"
ORDINARY_APP = "events"


@pytest.fixture
def clock(monkeypatch):
    now = {"at": utc_now()}
    monkeypatch.setattr(sessions, "utc_now", lambda: now["at"])
    monkeypatch.setattr(session_policy, "utc_now", lambda: now["at"])
    return now


def advance(clock, **delta) -> None:
    clock["at"] = clock["at"] + timedelta(**delta)


async def open_session(db, *, app_name: str | None, user=None, superuser: bool = False):
    user = user or await make_user(db, superuser=superuser)
    row, secret = await sessions.create_session(
        session=db, user=user, app_name=app_name, enforce_approval=False
    )
    return user, row, secret


async def stored(db, secret: str) -> LoginSession:
    row = await service.get_session_by_secret(session=db, session_secret=secret)
    assert row is not None
    await db.refresh(row)
    return row


# --- Policy ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "app_name", ["gaa-admin", "barrels-admin", "cap", "hr", "cms", "ticketing"]
)
def test_privileged_apps_get_twelve_hours_and_thirty_minutes_idle(app_name):
    policy = session_policy.session_policy(app_name)
    assert policy.absolute == timedelta(hours=12)
    assert policy.idle == timedelta(minutes=30)


@pytest.mark.parametrize("app_name", [None, "account", "events", "bookings", "made-up"])
def test_ordinary_sessions_get_thirty_days_and_fourteen_days_idle(app_name):
    policy = session_policy.session_policy(app_name)
    assert policy.absolute == timedelta(days=30)
    assert policy.idle == timedelta(days=14)


def test_an_app_cap_shortens_the_absolute_lifetime_only():
    assert session_policy.session_policy("shopkeeper").absolute == timedelta(hours=12)
    assert session_policy.session_policy("shopkeeper").idle == timedelta(days=14)


def test_lifetimes_come_from_settings(monkeypatch):
    monkeypatch.setattr(auth_settings, "SESSION_PRIVILEGED_ABSOLUTE_HOURS", 8)
    monkeypatch.setattr(auth_settings, "SESSION_PRIVILEGED_IDLE_MINUTES", 20)
    policy = session_policy.session_policy(STAFF_APP)
    assert (policy.absolute, policy.idle) == (timedelta(hours=8), timedelta(minutes=20))


# --- Absolute lifetime ----------------------------------------------------------


async def test_a_staff_session_expires_twelve_hours_after_sign_in(db_async, clock):
    _, row, _ = await open_session(db_async, app_name=STAFF_APP)
    assert row.expires_at == clock["at"] + timedelta(hours=12)


async def test_an_account_session_expires_thirty_days_after_sign_in(db_async, clock):
    _, row, _ = await open_session(db_async, app_name=None)
    assert row.expires_at == clock["at"] + timedelta(days=30)


async def test_refreshing_never_extends_the_absolute_lifetime(
    async_client, db_async, clock
):
    _, row, secret = await open_session(db_async, app_name=STAFF_APP)
    end = row.expires_at
    for _ in range(28):  # refreshed every 25 minutes: busy, so never idle
        advance(clock, minutes=25)
        response = await async_client.post(REFRESH, json={"session_token": secret})
        assert response.status_code == 200, response.text
        secret = response.json()["session_token"]
        assert (await stored(db_async, secret)).expires_at == end

    advance(clock, minutes=25)  # 12 hours 5 minutes after sign-in
    refused = await async_client.post(REFRESH, json={"session_token": secret})
    assert refused.status_code == 401
    assert refused.json()["code"] == "session_expired"
    assert (await stored(db_async, secret)).revoked_at is not None


async def test_an_old_thirty_day_staff_session_is_held_to_the_new_lifetime(
    async_client, db_async, clock
):
    """Rows issued before the policy keep their 30-day ``expires_at``."""
    _, row, secret = await open_session(db_async, app_name=STAFF_APP)
    row.expires_at = clock["at"] + timedelta(days=30)
    row.signed_in_at = clock["at"] - timedelta(hours=13)
    await db_async.commit()

    refused = await async_client.post(EXCHANGE, json={"session_token": secret})

    assert refused.status_code == 401
    assert refused.json()["code"] == "session_expired"
    assert (await stored(db_async, secret)).revoked_at is not None


async def test_an_ordinary_session_survives_a_staff_lifetime(
    async_client, db_async, clock
):
    _, _, secret = await open_session(db_async, app_name=None)
    advance(clock, hours=13)
    ok = await async_client.post(EXCHANGE, json={"session_token": secret})
    assert ok.status_code == 200, ok.text
    advance(clock, days=31)
    refused = await async_client.post(EXCHANGE, json={"session_token": secret})
    assert refused.status_code == 401
    assert refused.json()["code"] == "session_expired"


# --- Idle timeout ---------------------------------------------------------------


async def test_a_staff_session_idle_for_half_an_hour_is_refused_with_its_own_code(
    async_client, db_async, clock
):
    _, _, secret = await open_session(db_async, app_name=STAFF_APP)
    advance(clock, minutes=31)

    refused = await async_client.post(EXCHANGE, json={"session_token": secret})

    assert refused.status_code == 401
    assert refused.json()["code"] == "session_idle"
    assert "inactivity" in refused.json()["detail"]
    assert (await stored(db_async, secret)).revoked_at is not None


async def test_use_moves_the_idle_clock_but_not_the_absolute_end(
    async_client, db_async, clock
):
    _, row, secret = await open_session(db_async, app_name=STAFF_APP)
    end = row.expires_at
    for _ in range(20):  # busy for 10 hours, never idle for half an hour
        advance(clock, minutes=29)
        ok = await async_client.post(EXCHANGE, json={"session_token": secret})
        assert ok.status_code == 200, ok.text
    assert (await stored(db_async, secret)).expires_at == end

    # Still busy, but 12 hours after sign-in the session is over, not idle.
    refused = ok
    while refused.status_code == 200:
        advance(clock, minutes=29)
        refused = await async_client.post(EXCHANGE, json={"session_token": secret})
    assert refused.status_code == 401
    assert refused.json()["code"] == "session_expired"
    assert clock["at"] >= end


async def test_refresh_refuses_an_idle_session_and_a_busy_one_rotates(
    async_client, db_async, clock
):
    _, _, idle = await open_session(db_async, app_name=STAFF_APP)
    _, _, busy = await open_session(db_async, app_name=STAFF_APP)
    advance(clock, minutes=29)
    assert (
        await async_client.post(REFRESH, json={"session_token": busy})
    ).status_code == 200
    advance(clock, minutes=2)

    refused = await async_client.post(REFRESH, json={"session_token": idle})
    assert refused.status_code == 401
    assert refused.json()["code"] == "session_idle"


async def test_an_account_session_idle_for_fourteen_days_is_refused(
    async_client, db_async, clock
):
    _, _, secret = await open_session(db_async, app_name=None)
    advance(clock, days=13)
    ok = await async_client.post(EXCHANGE, json={"session_token": secret})
    assert ok.status_code == 200
    advance(clock, days=15)
    refused = await async_client.post(EXCHANGE, json={"session_token": secret})
    assert refused.status_code == 401
    assert refused.json()["code"] == "session_idle"


async def test_the_idle_clock_is_set_by_the_server_not_the_client(
    async_client, db_async, clock
):
    _, _, secret = await open_session(db_async, app_name=STAFF_APP)
    advance(clock, minutes=31)
    refused = await async_client.post(
        EXCHANGE,
        json={"session_token": secret},
        headers={"Date": "Thu, 01 Jan 2099 00:00:00 GMT", "X-Last-Used": "now"},
    )
    assert refused.status_code == 401


async def test_an_access_token_of_an_idle_session_is_refused_with_the_code(
    db_async, clock
):
    user, row, _ = await open_session(db_async, app_name=STAFF_APP)
    token, _ = sessions.issue_access_token_for_user(user=user, db_session=row)
    await require_live_token_session(db_async, token)

    row.last_used_at = clock["at"] - timedelta(minutes=31)
    await db_async.commit()

    with pytest.raises(AuthenticationError) as caught:
        await require_live_token_session(db_async, token)
    assert caught.value.extra == {"code": "session_idle"}


# --- Cookie routes --------------------------------------------------------------


async def test_cookie_use_records_activity_at_most_once_a_minute(db_async, clock):
    _, row, _ = await open_session(db_async, app_name=STAFF_APP)
    opened = row.last_used_at

    advance(clock, seconds=30)
    await sessions.record_activity(session=db_async, db_session=row)
    assert row.last_used_at == opened

    advance(clock, seconds=40)
    await sessions.record_activity(session=db_async, db_session=row)
    assert row.last_used_at == clock["at"]


# --- Privileged people, in any app (#2915 review) -------------------------------


async def test_a_privileged_persons_account_session_gets_the_privileged_lifetimes(
    db_async, clock
):
    _, row, _ = await open_session(db_async, app_name=None, superuser=True)
    assert row.privileged is True
    assert row.expires_at == clock["at"] + timedelta(hours=12)
    _, ordinary, _ = await open_session(db_async, app_name=None)
    assert ordinary.privileged is False


async def test_a_privileged_account_session_ends_after_thirty_idle_minutes(
    async_client, db_async, clock
):
    _, _, secret = await open_session(db_async, app_name=None, superuser=True)
    advance(clock, minutes=29)
    assert (
        await async_client.post(EXCHANGE, json={"session_token": secret})
    ).status_code == 200
    advance(clock, minutes=31)

    refused = await async_client.post(EXCHANGE, json={"session_token": secret})

    assert refused.status_code == 401
    assert refused.json()["code"] == "session_idle"


async def test_a_privileged_account_sessions_token_is_refused_after_twelve_hours_and_idle(
    db_async, clock
):
    user, row, _ = await open_session(db_async, app_name=None, superuser=True)
    token, _ = sessions.issue_access_token_for_user(user=user, db_session=row)
    await require_live_token_session(db_async, token)

    advance(clock, minutes=31)
    with pytest.raises(AuthenticationError) as idle:
        await require_live_token_session(db_async, token)
    assert idle.value.extra == {"code": "session_idle"}

    # The refusal revoked it; a second session shows the absolute end.
    other_user, other, _ = await open_session(db_async, app_name=None, superuser=True)
    other_token, _ = sessions.issue_access_token_for_user(
        user=other_user, db_session=other
    )
    advance(clock, hours=12)
    other.last_used_at = clock["at"]
    await db_async.commit()
    with pytest.raises(AuthenticationError) as expired:
        await require_live_token_session(db_async, other_token)
    assert expired.value.extra == {"code": "session_expired"}


async def test_a_role_gained_later_moves_older_sessions_to_the_privileged_policy(
    async_client, db_async, clock
):
    user, row, secret = await open_session(db_async, app_name=None)
    assert row.privileged is False
    advance(clock, hours=13)
    user.is_superuser = True
    db_async.add(user)
    await db_async.commit()

    refused = await async_client.post(EXCHANGE, json={"session_token": secret})

    assert refused.status_code == 401
    assert refused.json()["code"] == "session_expired"
    assert (await stored(db_async, secret)).privileged is True


async def test_an_idle_privileged_account_session_cannot_start_a_handoff(
    async_client, db_async, clock, monkeypatch
):
    monkeypatch.setattr(
        auth_settings,
        "EVENTS_SSO_CLIENT_SECRET",
        SecretStr("events-test-client-secret"),
    )
    _, _, secret = await open_session(db_async, app_name=None, superuser=True)
    start = {"session_token": secret, "state": "s" * 24, "join": False}
    handoff = "/api/v1/auth/apps/events/handoff"
    assert (await async_client.post(handoff, json=start)).status_code == 200

    advance(clock, minutes=31)

    refused = await async_client.post(handoff, json=start)
    assert refused.status_code == 401


# --- Background polling ---------------------------------------------------------


async def test_a_background_exchange_does_not_move_the_idle_clock(
    async_client, db_async, clock
):
    _, row, secret = await open_session(db_async, app_name=STAFF_APP)
    opened = row.last_used_at
    headers = {"X-Background-Request": "1"}
    for _ in range(3):
        advance(clock, minutes=9)
        ok = await async_client.post(
            EXCHANGE, json={"session_token": secret}, headers=headers
        )
        assert ok.status_code == 200, ok.text
    assert (await stored(db_async, secret)).last_used_at == opened

    # Polling alone cannot keep it alive: 30 minutes after the last real use it ends.
    advance(clock, minutes=4)
    refused = await async_client.post(
        EXCHANGE, json={"session_token": secret}, headers=headers
    )
    assert refused.status_code == 401
    assert refused.json()["code"] == "session_idle"


async def test_the_header_can_only_shorten_a_session(async_client, db_async, clock):
    _, _, secret = await open_session(db_async, app_name=STAFF_APP)
    advance(clock, minutes=29)
    # Any other value is an ordinary request: it counts as activity.
    ok = await async_client.post(
        EXCHANGE, json={"session_token": secret}, headers={"X-Background-Request": "0"}
    )
    assert ok.status_code == 200
    advance(clock, minutes=29)
    assert (
        await async_client.post(EXCHANGE, json={"session_token": secret})
    ).status_code == 200


# --- Settings bounds ------------------------------------------------------------


@pytest.mark.parametrize(
    "overrides",
    [
        {"SESSION_PRIVILEGED_ABSOLUTE_HOURS": 0},
        {"SESSION_PRIVILEGED_ABSOLUTE_HOURS": 25},
        {"SESSION_PRIVILEGED_IDLE_MINUTES": 0},
        {"SESSION_PRIVILEGED_IDLE_MINUTES": 241},
        {"SESSION_EXPIRE_DAYS": 0},
        {"SESSION_EXPIRE_DAYS": 91},
        {"SESSION_IDLE_DAYS": 0},
        {"SESSION_IDLE_DAYS": 91},
    ],
)
def test_lifetime_settings_are_bounded(overrides):
    with pytest.raises(ValidationError):
        AuthConfig.model_validate(overrides)


async def test_sync_privilege_in_a_rotation_does_not_release_the_row_locks(db_async):
    """``rotate_session`` holds locks on the user and session rows: raising the stamp
    there must only flush, never commit (#2193)."""
    user, row, _ = await open_session(db_async, app_name=None)
    user.is_superuser = True
    db_async.add(user)
    await db_async.commit()

    await sessions.sync_privilege(
        session=db_async, db_session=row, user=user, commit=False
    )
    assert row.privileged is True
    await db_async.rollback()

    await db_async.refresh(row)
    assert row.privileged is False
    await db_async.refresh(user)
    await sessions.sync_privilege(session=db_async, db_session=row, user=user)
    await db_async.refresh(row)
    assert row.privileged is True


# --- Review follow-ups (#2915) ---------------------------------------------------


async def test_a_rotation_keeps_the_privilege_stamp_after_the_role_is_removed(
    db_async, clock
):
    user, row, _ = await open_session(db_async, app_name=None, superuser=True)
    assert row.privileged is True
    advance(clock, minutes=10)
    user.is_superuser = False
    db_async.add(user)
    await db_async.commit()
    advance(clock, minutes=10)

    successor, _ = await sessions.rotate_session(
        session=db_async, db_session=row, user=user
    )

    assert successor.privileged is True
    assert successor.expires_at <= row.signed_in_at + timedelta(hours=12)


async def test_a_fresh_sign_in_after_the_role_is_removed_is_ordinary(db_async):
    user = await make_user(db_async, superuser=False)
    _, row, _ = await open_session(db_async, app_name=None, user=user)
    assert row.privileged is False


@pytest.mark.parametrize("path", [REFRESH, EXCHANGE])
async def test_a_capped_app_session_past_its_cap_answers_with_the_expiry_code(
    async_client, db_async, clock, path
):
    _, _, secret = await open_session(db_async, app_name="ticketing")
    advance(clock, hours=13)

    refused = await async_client.post(path, json={"session_token": secret})

    assert refused.status_code == 401
    assert refused.json()["code"] == "session_expired"


async def test_a_bearer_token_past_its_deadline_revokes_the_session(db_async, clock):
    user, row, secret = await open_session(db_async, app_name=STAFF_APP)
    token, _ = sessions.issue_access_token_for_user(user=user, db_session=row)
    advance(clock, minutes=31)

    with pytest.raises(AuthenticationError) as idle:
        await require_live_token_session(db_async, token)

    assert idle.value.extra == {"code": "session_idle"}
    assert (await stored(db_async, secret)).revoked_at is not None


async def test_an_exchange_cannot_revive_a_session_that_went_idle_midway(
    db_async, clock, monkeypatch
):
    """The deadline passes while the exchange is still checking the person's
    authenticator: the activity write must not move the idle clock past it."""
    from src.auth import privileged_mfa

    _, _, secret = await open_session(db_async, app_name=STAFF_APP)
    advance(clock, minutes=29)
    real = privileged_mfa.require_privileged_mfa

    async def slow(*args, **kwargs):
        advance(clock, minutes=2)
        return await real(*args, **kwargs)

    monkeypatch.setattr(privileged_mfa, "require_privileged_mfa", slow)

    with pytest.raises(AuthenticationError) as ended:
        await sessions.exchange_session_for_access_token(
            session=db_async, session_secret=secret
        )

    assert ended.value.extra == {"code": "session_idle"}
    row = await stored(db_async, secret)
    assert row.revoked_at is not None
