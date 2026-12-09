"""Sign-in, lockout, authenticator, password and session events are audited (#2916).

Each event is one ``account_security`` audit row under the account. No row holds a
password, code, token or the address, and a failed audit write never breaks sign-in.
"""

import json

import pyotp
import pytest
from cryptography.fernet import Fernet
from fakeredis import FakeAsyncRedis
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit import service as audit_service
from src.audit.models import AuditEntry
from src.auth import service, totp
from src.auth.audit_events import PASSWORD_RESET, record_auth_event
from src.auth.config import auth_settings
from src.auth.lockout import factor_lockout, login_address_lockout, login_lockout
from src.auth.models import User
from src.rate_limit import limiter
from tests.factories import make_user

SESSIONS = "/api/v1/auth/sessions"
TOKEN = "/api/v1/auth/token"
LOGOUT = "/api/v1/auth/sessions/logout"
LOGOUT_ALL = "/api/v1/auth/sessions/logout-all"
PASSWORD = "password123"
WRONG = "wrong-password-1"


@pytest.fixture(autouse=True)
def in_memory_lockouts(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(limiter, "enabled", False)
    monkeypatch.setattr(
        auth_settings, "AUTH_TOTP_ENCRYPTION_KEYS", [Fernet.generate_key().decode()]
    )
    for lock in (login_lockout, login_address_lockout, factor_lockout):
        monkeypatch.setattr(lock, "_client", FakeAsyncRedis(decode_responses=True))
        monkeypatch.setattr(lock, "_enabled", True)


async def rows(db: AsyncSession, user: User, action: str | None = None):
    query = select(AuditEntry).where(
        AuditEntry.record_type == "account_security",
        AuditEntry.record_id == str(user.id),
    )
    if action is not None:
        query = query.where(AuditEntry.action == action)
    return list(
        (await db.execute(query.order_by(AuditEntry.created_at))).scalars().all()
    )


def fields(entry: AuditEntry) -> dict[str, str]:
    return {change["field"]: change["new"] for change in entry.changes}


async def two_step_user(db: AsyncSession) -> tuple[User, str]:
    user = await make_user(db)
    secret = pyotp.random_base32()
    user.totp_secret = totp.encrypt_secret(secret)
    user.totp_enabled = True
    db.add(user)
    await db.commit()
    return user, secret


async def test_password_sign_in_is_audited(async_client, db_async):
    user = await make_user(db_async)

    response = await async_client.post(
        SESSIONS, json={"email": user.email, "password": PASSWORD}
    )

    assert response.status_code == 200, response.text
    (entry,) = await rows(db_async, user, "password_sign_in")
    assert entry.actor_user_id == user.id
    assert entry.created_at is not None
    assert fields(entry)["method"] == "password"
    assert fields(entry)["outcome"] == "ok"


async def test_token_sign_in_is_audited(async_client, db_async):
    user = await make_user(db_async)
    response = await async_client.post(
        TOKEN, data={"username": user.email, "password": PASSWORD}
    )
    assert response.status_code == 200, response.text
    assert len(await rows(db_async, user, "password_sign_in")) == 1


async def test_a_wrong_password_is_audited_for_a_real_account(async_client, db_async):
    user = await make_user(db_async)

    response = await async_client.post(
        SESSIONS, json={"email": user.email, "password": WRONG}
    )

    assert response.status_code == 400
    (entry,) = await rows(db_async, user, "sign_in_failed")
    assert fields(entry)["outcome"] == "failed"
    assert fields(entry)["method"] == "password"
    assert await rows(db_async, user, "password_sign_in") == []


async def test_an_unknown_address_writes_no_audit_row(async_client, db_async):
    before = await db_async.scalar(select(func.count()).select_from(AuditEntry))

    response = await async_client.post(
        SESSIONS, json={"email": "nobody@example.com", "password": WRONG}
    )

    assert response.status_code == 400
    after = await db_async.scalar(select(func.count()).select_from(AuditEntry))
    assert after == before


async def test_the_lockout_is_audited_once(async_client, db_async):
    user = await make_user(db_async)
    for _ in range(auth_settings.LOGIN_MAX_FAILED_ATTEMPTS + 2):
        await async_client.post(SESSIONS, json={"email": user.email, "password": WRONG})

    assert len(await rows(db_async, user, "sign_in_locked")) == 1
    # The refused attempts after the lock are not rows: only the five real failures.
    assert (
        len(await rows(db_async, user, "sign_in_failed"))
        == auth_settings.LOGIN_MAX_FAILED_ATTEMPTS
    )


async def test_a_wrong_authenticator_code_is_audited(async_client, db_async):
    user, _ = await two_step_user(db_async)

    response = await async_client.post(
        SESSIONS,
        json={"email": user.email, "password": PASSWORD, "totp_code": "000000"},
    )

    assert response.status_code == 400
    (entry,) = await rows(db_async, user, "factor_failed")
    assert fields(entry)["method"] == "authenticator"
    assert fields(entry)["outcome"] == "failed"
    assert await rows(db_async, user, "password_sign_in") == []


async def test_a_wrong_emailed_code_is_audited(async_client, db_async):
    user = await make_user(db_async)

    response = await async_client.post(
        "/api/v1/auth/apps/events/email-code/verify",
        json={"email": user.email, "code": "123456"},
    )

    assert response.status_code == 400
    (entry,) = await rows(db_async, user, "sign_in_failed")
    assert fields(entry)["method"] == "email_code"
    assert fields(entry)["app"] == "events"


async def test_password_change_and_reset_are_audited(db_async):
    user = await make_user(db_async)

    await service.set_password(session=db_async, user=user, new_password="new-pass-123")
    await service.set_password(
        session=db_async,
        user=user,
        new_password="newer-pass-123",
        audit_action=PASSWORD_RESET,
    )

    assert len(await rows(db_async, user, "password_changed")) == 1
    assert len(await rows(db_async, user, "password_reset")) == 1


async def test_logout_and_logout_all_are_audited(async_client, db_async):
    user = await make_user(db_async)
    first = (
        await async_client.post(
            SESSIONS, json={"email": user.email, "password": PASSWORD}
        )
    ).json()["session_token"]
    second = (
        await async_client.post(
            SESSIONS, json={"email": user.email, "password": PASSWORD}
        )
    ).json()["session_token"]

    assert (
        await async_client.post(LOGOUT, json={"session_token": first})
    ).status_code == 200
    # A second logout of the same session is idempotent and writes nothing more.
    await async_client.post(LOGOUT, json={"session_token": first})
    assert len(await rows(db_async, user, "session_revoked")) == 1

    assert (
        await async_client.post(LOGOUT_ALL, json={"session_token": second})
    ).status_code == 200
    assert len(await rows(db_async, user, "sessions_revoked_all")) == 1


async def test_no_row_holds_a_secret_or_the_address(async_client, db_async):
    user = await make_user(db_async)
    await async_client.post(SESSIONS, json={"email": user.email, "password": WRONG})
    await async_client.post(SESSIONS, json={"email": user.email, "password": PASSWORD})
    await service.set_password(session=db_async, user=user, new_password="new-pass-123")

    text = json.dumps([entry.changes for entry in await rows(db_async, user)])

    for secret in (PASSWORD, WRONG, "new-pass-123", user.email, user.hashed_password):
        assert secret not in text


async def test_a_failed_audit_write_never_breaks_sign_in(
    async_client, db_async, monkeypatch, caplog
):
    user = await make_user(db_async)

    async def broken(*_args, **_kwargs):
        raise RuntimeError("audit table unavailable")

    monkeypatch.setattr(audit_service, "record_change", broken)

    with caplog.at_level("WARNING"):
        ok = await async_client.post(
            SESSIONS, json={"email": user.email, "password": PASSWORD}
        )
        refused = await async_client.post(
            SESSIONS, json={"email": user.email, "password": WRONG}
        )

    assert ok.status_code == 200, ok.text
    assert refused.status_code == 400
    assert "Audit write failed for an auth event" in caplog.text
    assert PASSWORD not in caplog.text


async def test_record_auth_event_leaves_the_callers_transaction_usable(
    db_async, monkeypatch
):
    user = await make_user(db_async)

    async def broken(*_args, **_kwargs):
        raise RuntimeError("audit table unavailable")

    monkeypatch.setattr(audit_service, "record_change", broken)
    user.first_name = "Changed"
    db_async.add(user)

    await record_auth_event(db_async, user, "password_sign_in")
    await db_async.commit()

    await db_async.refresh(user)
    assert user.first_name == "Changed"
