"""Issue #3083: email, password and two-step changes need a fresh "Confirm it's you".

The server refuses each change (403 ``recent_sign_in_required``) on a session that is
neither freshly signed in nor freshly confirmed, even when the old proof in the body
is sent. After ``POST /auth/users/me/confirm`` the change goes through with no proof in
the body, the requesting session stays signed in, and a password or email change ends
the other sessions.
"""

from datetime import timedelta

import pyotp
import pytest
from fakeredis import FakeAsyncRedis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import service
from src.auth.lockout import factor_lockout, login_address_lockout, login_lockout
from src.auth.models import Session as AuthSession
from src.auth.models import User
from src.auth.utils import verify_password_async
from src.utils.datetime import utc_now
from tests.factories import make_user

CONFIRM = "/api/v1/auth/users/me/confirm"
ME = "/api/v1/auth/users/me"
PASSWORD_URL = "/api/v1/auth/users/me/password"
TWOFA = "/api/v1/auth/users/me/security/2fa"
RECOVERY = "/api/v1/auth/users/me/security/recovery-codes"
PASSWORD = "password123"
NEW_PASSWORD = "a-brand-new-passphrase-42"
REFUSED_CODE = "recent_sign_in_required"


@pytest.fixture(autouse=True)
def in_memory_lockouts(monkeypatch: pytest.MonkeyPatch) -> None:
    for lock in (login_lockout, login_address_lockout, factor_lockout):
        monkeypatch.setattr(lock, "_client", FakeAsyncRedis(decode_responses=True))
        monkeypatch.setattr(lock, "_enabled", True)


async def _session(db: AsyncSession, user: User, *, old: bool = True):
    """A session of the account app; ``old`` backdates its sign-in an hour."""
    db_session, _ = await service.create_session(
        session=db,
        user=user,
        client_type="web",
        app_name="account",
        enforce_approval=False,
    )
    if old:
        long_ago = utc_now() - timedelta(hours=1)
        db_session.signed_in_at = long_ago
        db_session.created_at = long_ago
        db.add(db_session)
        await db.commit()
    token, _ = service.issue_access_token_for_user(
        user=user,
        expires_delta=service.get_session_access_token_expires_delta(),
        db_session=db_session,
    )
    return db_session, {"Authorization": f"Bearer {token}"}


async def _alive(db: AsyncSession, session_id) -> bool:
    db.expire_all()
    found = await db.scalar(select(AuthSession.id).where(AuthSession.id == session_id))
    return found is not None


async def _two_step_user(db: AsyncSession) -> User:
    user = await make_user(db)
    user.totp_enabled = True
    user.totp_secret = pyotp.random_base32()
    db.add(user)
    await db.commit()
    return user


async def test_email_change_is_refused_without_a_fresh_confirmation(
    async_client, db_async
):
    user = await make_user(db_async)
    old_email = user.email
    _, headers = await _session(db_async, user)

    refused = await async_client.patch(
        ME,
        headers=headers,
        json={"email": "new-address@example.com", "current_password": PASSWORD},
    )
    assert refused.status_code == 403
    assert refused.json()["code"] == REFUSED_CODE
    await db_async.refresh(user)
    assert user.email == old_email


async def test_email_change_keeps_this_device_and_ends_the_others(
    async_client, db_async
):
    user = await make_user(db_async)
    this_session, headers = await _session(db_async, user)
    other_session, _ = await _session(db_async, user)
    this_id, other_id = this_session.id, other_session.id

    confirmed = await async_client.post(
        CONFIRM, json={"password": PASSWORD}, headers=headers
    )
    assert confirmed.status_code == 200, confirmed.text
    changed = await async_client.patch(
        ME, headers=headers, json={"email": "new-address@example.com"}
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["email"] == "new-address@example.com"

    assert await _alive(db_async, this_id)
    assert not await _alive(db_async, other_id)
    still_in = await async_client.get(ME, headers=headers)
    assert still_in.status_code == 200


async def test_a_name_change_needs_no_confirmation(async_client, db_async):
    user = await make_user(db_async)
    _, headers = await _session(db_async, user)
    response = await async_client.patch(
        ME, headers=headers, json={"first_name": "Renamed"}
    )
    assert response.status_code == 200, response.text


async def test_password_change_is_refused_without_a_fresh_confirmation(
    async_client, db_async
):
    user = await make_user(db_async)
    _, headers = await _session(db_async, user)

    refused = await async_client.patch(
        PASSWORD_URL,
        headers=headers,
        json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
    )
    assert refused.status_code == 403
    assert refused.json()["code"] == REFUSED_CODE
    await db_async.refresh(user)
    assert await verify_password_async(PASSWORD, user.hashed_password)


async def test_password_change_keeps_this_device_and_ends_the_others(
    async_client, db_async
):
    user = await make_user(db_async)
    this_session, headers = await _session(db_async, user)
    other_session, _ = await _session(db_async, user)
    this_id, other_id = this_session.id, other_session.id

    confirmed = await async_client.post(
        CONFIRM, json={"password": PASSWORD}, headers=headers
    )
    assert confirmed.status_code == 200, confirmed.text
    changed = await async_client.patch(
        PASSWORD_URL, headers=headers, json={"new_password": NEW_PASSWORD}
    )
    assert changed.status_code == 200, changed.text

    await db_async.refresh(user)
    assert await verify_password_async(NEW_PASSWORD, user.hashed_password)
    assert await _alive(db_async, this_id)
    assert not await _alive(db_async, other_id)
    assert (await async_client.get(ME, headers=headers)).status_code == 200


async def test_a_wrong_current_password_sent_is_still_refused(async_client, db_async):
    user = await make_user(db_async)
    _, headers = await _session(db_async, user, old=False)
    response = await async_client.patch(
        PASSWORD_URL,
        headers=headers,
        json={"current_password": "not-the-password", "new_password": NEW_PASSWORD},
    )
    assert response.status_code == 400


async def test_a_fresh_sign_in_needs_no_separate_confirmation(async_client, db_async):
    user = await make_user(db_async)
    _, headers = await _session(db_async, user, old=False)
    response = await async_client.patch(
        PASSWORD_URL, headers=headers, json={"new_password": NEW_PASSWORD}
    )
    assert response.status_code == 200, response.text


async def test_the_new_password_must_differ_when_no_old_one_is_sent(
    async_client, db_async
):
    user = await make_user(db_async, password=NEW_PASSWORD)
    _, headers = await _session(db_async, user, old=False)
    response = await async_client.patch(
        PASSWORD_URL, headers=headers, json={"new_password": NEW_PASSWORD}
    )
    assert response.status_code == 400


async def test_two_step_changes_are_refused_without_a_fresh_confirmation(
    async_client, db_async
):
    user = await _two_step_user(db_async)
    _, headers = await _session(db_async, user)
    code = pyotp.TOTP(user.totp_secret).now()

    for method, url, body in (
        ("POST", f"{TWOFA}/setup", None),
        (
            "POST",
            f"{TWOFA}/disable",
            {"password": PASSWORD, "code": code},
        ),
        ("POST", RECOVERY, {"password": PASSWORD, "code": code}),
    ):
        refused = await async_client.request(method, url, headers=headers, json=body)
        assert refused.status_code == 403, url
        assert refused.json()["code"] == REFUSED_CODE, url
    await db_async.refresh(user)
    assert user.totp_enabled is True


async def test_two_step_can_be_turned_off_and_codes_replaced_after_confirming(
    async_client, db_async
):
    user = await _two_step_user(db_async)
    _, headers = await _session(db_async, user)

    confirmed = await async_client.post(
        CONFIRM,
        json={"password": PASSWORD, "code": pyotp.TOTP(user.totp_secret).now()},
        headers=headers,
    )
    assert confirmed.status_code == 200, confirmed.text

    codes = await async_client.post(RECOVERY, headers=headers, json={})
    assert codes.status_code == 200, codes.text
    assert len(codes.json()["codes"]) == 8
    off = await async_client.post(f"{TWOFA}/disable", headers=headers, json={})
    assert off.status_code == 200, off.text
    await db_async.refresh(user)
    assert user.totp_enabled is False


async def test_enrolling_starts_only_after_confirming(async_client, db_async):
    user = await make_user(db_async)
    _, headers = await _session(db_async, user)
    refused = await async_client.post(f"{TWOFA}/setup", headers=headers)
    assert refused.status_code == 403
    assert refused.json()["code"] == REFUSED_CODE

    await async_client.post(CONFIRM, json={"password": PASSWORD}, headers=headers)
    started = await async_client.post(f"{TWOFA}/setup", headers=headers)
    # Past the gate: 200, or 503 where no authenticator storage is set up (CI).
    assert started.status_code in (200, 503), started.text
