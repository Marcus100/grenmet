"""The account app's own session (ADR-0057) on the account page's calls.

account.barrels.gd may list, join and leave apps and read its own account,
access and rewards. Every other app's session stays refused, and an inactive
person gets 401 everywhere. A handoff never accepts the account app's session.
"""

from datetime import timedelta

import pytest

from src.auth import service
from src.auth.config import auth_settings
from src.auth.models import User
from src.auth.utils import create_access_token, get_password_hash
from src.utils.datetime import utc_now

BASE = "/api/v1/auth/account/apps"
ME = "/api/v1/auth/users/me"
ACCESS = "/api/v1/auth/access/me"
TICKETS = "/api/v1/rewards/me/tickets"
HANDOFF = "/api/v1/auth/apps/events/handoff"


async def _session(db_async, app_name, *, email="resident@example.com", active=True):
    user = User(
        email=email,
        username=email.split("@", 1)[0],
        first_name="Resident",
        last_name="Person",
        hashed_password=get_password_hash("Resident-password-123!"),
        email_verified_at=utc_now(),
        is_active=active,
    )
    db_async.add(user)
    await db_async.commit()
    _, secret = await service.create_session(
        session=db_async, user=user, app_name=app_name
    )
    return secret


async def _direct_token(db_async, secret, app: str) -> dict[str, str]:
    """A token for this session with the given app claim, without the exchange.

    The exchange refuses a session the person is not eligible for; the refusal
    under test is the account routes', so the token is minted directly."""
    row = await service.get_active_session_by_secret(
        session=db_async, session_secret=secret
    )
    assert row is not None
    token = create_access_token(
        str(row.user_id),
        expires_delta=timedelta(minutes=5),
        app=app,
        session_id=str(row.id),
    )
    return {"Authorization": f"Bearer {token}"}


async def _bearer(async_client, secret) -> dict[str, str]:
    exchanged = await async_client.post(
        "/api/v1/auth/sessions/access-token", json={"session_token": secret}
    )
    assert exchanged.status_code == 200, exchanged.text
    return {"Authorization": f"Bearer {exchanged.json()['access_token']}"}


@pytest.fixture
async def seeded(monkeypatch, db_async):
    from src.auth.permissions import seed_permissions_and_roles_async

    await seed_permissions_and_roles_async(db_async)
    # Events accepts single sign-on only when its secret is set.
    monkeypatch.setattr(auth_settings, "EVENTS_SSO_CLIENT_SECRET", "s" * 40)


@pytest.mark.asyncio
async def test_account_session_lists_joins_and_leaves_apps(
    async_client, db_async, seeded
):
    _ = seeded
    secret = await _session(db_async, "auth", email="first@example.com")
    listed = await async_client.post(BASE, json={"session_token": secret})
    assert listed.status_code == 200, listed.text

    account_secret = await _session(db_async, "account", email="second@example.com")
    listed = await async_client.post(BASE, json={"session_token": account_secret})
    assert listed.status_code == 200, listed.text
    keys = {app["key"]: app for app in listed.json()}
    # The account app is not listed to itself; it is never left from here.
    assert "account" not in keys
    assert "events" in keys

    joined = await async_client.post(
        f"{BASE}/events/join", json={"session_token": account_secret}
    )
    assert joined.status_code == 200, joined.text
    assert joined.json() == {"joined": True, "pending": False}

    left = await async_client.post(
        f"{BASE}/events/leave", json={"session_token": account_secret}
    )
    assert left.status_code == 200, left.text
    assert left.json()["left"] is True


@pytest.mark.asyncio
async def test_other_app_sessions_stay_refused(async_client, db_async, seeded):
    _ = seeded
    bookings = await _session(db_async, "bookings")
    for path in ("", "/events/join", "/events/leave"):
        method = async_client.post
        response = await method(f"{BASE}{path}", json={"session_token": bookings})
        assert response.status_code == 401, path


@pytest.mark.asyncio
async def test_inactive_account_session_is_refused(async_client, db_async, seeded):
    _ = seeded
    secret = await _session(db_async, "auth", email="gone@example.com", active=False)
    response = await async_client.post(BASE, json={"session_token": secret})
    assert response.status_code == 401
    account_secret = await _session(
        db_async, "account", email="gone-too@example.com", active=False
    )
    response = await async_client.post(BASE, json={"session_token": account_secret})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_account_session_cannot_leave_the_account(async_client, db_async, seeded):
    _ = seeded
    secret = await _session(db_async, "account", email="keeper@example.com")
    response = await async_client.post(
        f"{BASE}/account/leave", json={"session_token": secret}
    )
    assert response.status_code == 403


@pytest.mark.asyncio
async def test_account_session_cannot_start_a_handoff(async_client, db_async, seeded):
    _ = seeded
    secret = await _session(db_async, "account", email="hand@example.com")
    response = await async_client.post(
        HANDOFF,
        json={"session_token": secret, "state": "x" * 24, "join": True},
    )
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_account_app_token_reads_its_own_account_and_access(
    async_client, db_async, seeded
):
    _ = seeded
    secret = await _session(db_async, "account", email="reader@example.com")
    await async_client.post(f"{BASE}/account/join", json={"session_token": secret})
    headers = await _bearer(async_client, secret)
    assert (await async_client.get(ME, headers=headers)).status_code == 200
    assert (await async_client.get(ACCESS, headers=headers)).status_code == 200
    tickets = await async_client.get(TICKETS, headers=headers)
    assert tickets.status_code == 200, tickets.text


@pytest.mark.asyncio
async def test_other_app_token_is_still_refused_on_the_account_reads(
    async_client, db_async, seeded
):
    _ = seeded
    secret = await _session(db_async, "bookings", email="other@example.com")
    headers = await _direct_token(db_async, secret, "bookings")
    for path in (ME, ACCESS, TICKETS):
        assert (await async_client.get(path, headers=headers)).status_code == 401, path
