"""The account app's own session (ADR-0057) on the account page's calls.

account.barrels.gd may list, join and leave apps and read its own account,
access and rewards. Every other app's session stays refused, and an inactive
person gets 401 everywhere. A handoff never accepts the account app's session.
"""

from datetime import timedelta

import pyotp
import pytest
from cryptography.fernet import Fernet

from src.auth import service, totp
from src.auth.config import auth_settings
from src.auth.models import User
from src.auth.user_queries import get_user_by_email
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


PROFILE = "/api/v1/auth/users/me/profile"
PHOTO = "/api/v1/profile-images/me"
PASSWORD = "Resident-password-123!"
SOME_ID = "00000000-0000-4000-8000-000000000001"
PROGRAM_ID = "00000000-0000-4000-8000-000000000002"


@pytest.mark.asyncio
async def test_account_app_token_changes_its_own_email(async_client, db_async, seeded):
    _ = seeded
    secret = await _session(db_async, "account", email="mover@example.com")
    joined = await async_client.post(
        f"{BASE}/account/join", json={"session_token": secret}
    )
    assert joined.status_code == 200, joined.text
    headers = await _bearer(async_client, secret)
    changed = await async_client.patch(
        ME,
        headers=headers,
        json={"email": "moved@example.com", "current_password": PASSWORD},
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["email"] == "moved@example.com"


@pytest.mark.asyncio
async def test_bookings_token_cannot_change_an_email(async_client, db_async, seeded):
    _ = seeded
    secret = await _session(db_async, "bookings", email="booker2@example.com")
    headers = await _direct_token(db_async, secret, "bookings")
    response = await async_client.patch(
        ME,
        headers=headers,
        json={"email": "nope@example.com", "current_password": PASSWORD},
    )
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_privileged_account_app_token_needs_mfa_for_profile_writes(
    async_client, db_async, seeded, monkeypatch
):
    """#2303: a superuser's account-app session without MFA cannot edit the profile."""
    _ = seeded
    monkeypatch.setattr(auth_settings, "AUTH_PRIVILEGED_MFA_MODE", "enforce")
    secret = await _session(db_async, "account", email="boss@example.com")
    user = await get_user_by_email(session=db_async, email="boss@example.com")
    assert user is not None
    user.is_superuser = True
    await db_async.commit()
    headers = await _direct_token(db_async, secret, "account")
    response = await async_client.patch(
        ME, headers=headers, json={"first_name": "Changed"}
    )
    assert response.status_code == 403, response.text


@pytest.mark.asyncio
async def test_privileged_account_app_token_with_mfa_edits_the_profile(
    async_client, db_async, seeded, monkeypatch
):
    _ = seeded
    monkeypatch.setattr(auth_settings, "AUTH_PRIVILEGED_MFA_MODE", "enforce")
    monkeypatch.setattr(
        auth_settings, "AUTH_TOTP_ENCRYPTION_KEYS", [Fernet.generate_key().decode()]
    )
    secret = await _session(db_async, "account", email="boss2@example.com")
    user = await get_user_by_email(session=db_async, email="boss2@example.com")
    assert user is not None
    user.is_superuser = True
    user.totp_secret = totp.encrypt_secret(pyotp.random_base32())
    user.totp_enabled = True
    row = await service.get_active_session_by_secret(
        session=db_async, session_secret=secret
    )
    assert row is not None
    row.mfa_verified_at = utc_now()
    await db_async.commit()
    headers = await _direct_token(db_async, secret, "account")
    response = await async_client.patch(
        ME, headers=headers, json={"first_name": "Changed"}
    )
    assert response.status_code == 200, response.text


# Every route the account page calls that now admits the account app's token.
# A bookings-app token must be refused on each of them, before any body check.
ACCOUNT_APP_ROUTES = [
    ("GET", ME, None),
    ("PATCH", ME, {}),
    ("POST", "/api/v1/auth/users/me/staff-access-request", None),
    ("GET", PROFILE, None),
    ("PATCH", PROFILE, {}),
    ("GET", PHOTO, None),
    ("GET", "/api/v1/auth/users/me/security", None),
    ("PATCH", "/api/v1/auth/users/me/password", {}),
    ("POST", "/api/v1/auth/users/me/security/recovery-codes", {}),
    ("DELETE", f"/api/v1/auth/users/me/security/sessions/{SOME_ID}", None),
    ("POST", "/api/v1/auth/users/me/security/2fa/setup", {}),
    ("POST", "/api/v1/auth/users/me/security/2fa/activate", {}),
    ("POST", "/api/v1/auth/users/me/security/2fa/disable", {}),
    ("POST", "/api/v1/auth/users/me/email-change/code", None),
    ("GET", ACCESS, None),
    ("GET", "/api/v1/rewards/me", None),
    ("GET", "/api/v1/rewards/me/badges", None),
    ("GET", TICKETS, None),
    ("GET", "/api/v1/rewards/me/passport", None),
    ("GET", "/api/v1/rewards/me/achievements", None),
    ("GET", "/api/v1/rewards/me/streak", None),
    ("POST", "/api/v1/rewards/me/check-ins", {"token": "x" * 12}),
    ("POST", "/api/v1/rewards/me/redemptions", {"program_id": PROGRAM_ID}),
    ("GET", "/api/v1/bookings/me/bookings", None),
    ("POST", BASE, None),
    ("POST", f"{BASE}/events/join", None),
    ("POST", f"{BASE}/events/leave", None),
]


@pytest.mark.asyncio
@pytest.mark.parametrize(("method", "path", "body"), ACCOUNT_APP_ROUTES)
async def test_bookings_session_is_refused_on_every_account_route(
    async_client, db_async, seeded, method, path, body
):
    _ = seeded
    secret = await _session(db_async, "bookings", email="refused@example.com")
    headers = await _direct_token(db_async, secret, "bookings")
    kwargs: dict = {"headers": headers}
    if body is not None:
        kwargs["json"] = body
    if path == BASE:
        kwargs["json"] = {"session_token": secret}
    elif path.startswith(BASE):
        kwargs.setdefault("json", {"session_token": secret})
    response = await async_client.request(method, path, **kwargs)
    assert response.status_code == 401, (method, path, response.text)


@pytest.mark.asyncio
async def test_account_app_is_not_listed_to_itself(
    async_client, db_async, seeded, monkeypatch
):
    _ = seeded
    # With its single sign-on secret set, the account app is a registered app.
    monkeypatch.setattr(auth_settings, "ACCOUNT_SSO_CLIENT_SECRET", "a" * 40)
    secret = await _session(db_async, "account", email="listed@example.com")
    listed = await async_client.post(BASE, json={"session_token": secret})
    assert listed.status_code == 200, listed.text
    assert "account" not in {app["key"] for app in listed.json()}


# The security area's routes (dev #2281 and this PR) admit the account app's
# own token. Each one must answer, not 401; the body may then be refused on its
# own checks (a wrong password, a missing code), which is fine.
@pytest.mark.asyncio
@pytest.mark.parametrize(("method", "path", "body"), ACCOUNT_APP_ROUTES)
async def test_account_app_token_is_admitted_on_every_account_route(
    async_client, db_async, seeded, method, path, body
):
    _ = seeded
    secret = await _session(db_async, "account", email="admitted@example.com")
    joined = await async_client.post(
        f"{BASE}/account/join", json={"session_token": secret}
    )
    assert joined.status_code == 200, joined.text
    headers = await _bearer(async_client, secret)
    kwargs: dict = {"headers": headers}
    if body is not None:
        kwargs["json"] = body
    response = await async_client.request(method, path, **kwargs)
    assert response.status_code != 401, (method, path, response.text)
