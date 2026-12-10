"""Issue #1535: changing the account email needs proof of the current sign-in.

A stolen or unattended session must not be able to move the account to another
address and then take it over through password recovery. The proof is the current
password, or for an account with no password a code emailed to the current address.
The old address is told after the change through the notifications outbox.
"""

import pytest
from sqlalchemy import select

from src.auth import app_service, service
from src.auth import email_change as email_change_module
from src.auth.schemas import UserUpdateMe
from src.exceptions import AppException
from src.notifications.models import OutboundEmail
from src.outbox import Outbox
from tests.factories import make_user
from tests.utils.utils import random_email

ME = "/api/v1/auth/users/me"
START_CODE = "/api/v1/auth/users/me/email-change/code"
PROOF_DETAIL = "email_change_proof_required"


async def _headers(db, user) -> dict[str, str]:
    """A signed-in session for ``user`` without going through the password form."""
    db_session, _ = await service.create_session(
        session=db,
        user=user,
        client_type="web",
        app_name="auth",
        enforce_approval=False,
    )
    token, _ = service.issue_access_token_for_user(
        user=user,
        expires_delta=service.get_session_access_token_expires_delta(),
        db_session=db_session,
    )
    return {"Authorization": f"Bearer {token}"}


def _capture_code_emails(monkeypatch) -> list[tuple[str, str]]:
    sent: list[tuple[str, str]] = []

    def capture(*, email: str, code: str, **_options: str) -> None:
        sent.append((email, code))

    monkeypatch.setattr(app_service, "_schedule_code_email", capture)
    return sent


async def _notices_to(db, address: str) -> list[OutboundEmail]:
    return list(
        (
            await db.scalars(
                select(OutboundEmail).where(OutboundEmail.to_email == address)
            )
        ).all()
    )


async def test_email_change_with_correct_password_is_accepted(async_client, db_async):
    user = await make_user(db_async)
    headers = await _headers(db_async, user)
    new_email = random_email()

    response = await async_client.patch(
        ME,
        json={"email": new_email, "current_password": "password123"},
        headers=headers,
    )

    assert response.status_code == 200
    assert response.json()["email"] == new_email
    await db_async.refresh(user)
    assert user.email == new_email
    assert user.email_verified_at is None


async def test_name_only_update_needs_no_proof(async_client, db_async):
    user = await make_user(db_async)
    headers = await _headers(db_async, user)

    response = await async_client.patch(
        ME, json={"first_name": "Ada", "last_name": "Lovelace"}, headers=headers
    )

    assert response.status_code == 200
    assert response.json()["first_name"] == "Ada"


async def test_same_email_with_no_password_needs_no_proof(async_client, db_async):
    user = await make_user(db_async)
    headers = await _headers(db_async, user)

    response = await async_client.patch(
        ME, json={"email": user.email, "first_name": "Ada"}, headers=headers
    )

    assert response.status_code == 200


async def test_old_address_is_told_through_the_outbox(async_client, db_async):
    user = await make_user(db_async)
    old_email = user.email
    headers = await _headers(db_async, user)

    response = await async_client.patch(
        ME,
        json={"email": random_email(), "current_password": "password123"},
        headers=headers,
    )

    assert response.status_code == 200
    notices = await _notices_to(db_async, old_email)
    assert len(notices) == 1
    notice = notices[0]
    assert notice.template == "notification"
    assert notice.transactional is True
    assert notice.subject == "Your email address was changed"
    queued = await db_async.scalar(
        select(Outbox).where(
            Outbox.topic == "email.deliver", Outbox.dedupe_key == str(notice.id)
        )
    )
    assert queued is not None


async def test_name_change_tells_nobody(async_client, db_async):
    user = await make_user(db_async)
    old_email = user.email
    headers = await _headers(db_async, user)

    await async_client.patch(ME, json={"first_name": "Ada"}, headers=headers)

    assert await _notices_to(db_async, old_email) == []


async def test_code_request_is_refused_for_a_password_account(
    async_client, db_async, monkeypatch
):
    user = await make_user(db_async)
    headers = await _headers(db_async, user)
    sent = _capture_code_emails(monkeypatch)

    response = await async_client.post(START_CODE, headers=headers)

    assert response.status_code == 400
    assert sent == []


class _OncePerKey:
    """Cooldown stand-in: each key is allowed once."""

    def __init__(self) -> None:
        self.seen: set[str] = set()

    async def allow(self, key: str) -> bool:
        if key in self.seen:
            return False
        self.seen.add(key)
        return True


async def test_code_requests_are_rate_limited_per_account(
    async_client, db_async, monkeypatch
):
    user = await make_user(db_async)
    user.password_setup_pending = True
    await db_async.commit()
    headers = await _headers(db_async, user)
    _capture_code_emails(monkeypatch)
    # The real cooldown is Redis-backed; CI has no Redis, so use a stand-in.
    monkeypatch.setattr(email_change_module, "email_code_cooldown", _OncePerKey())

    first = await async_client.post(START_CODE, headers=headers)
    second = await async_client.post(START_CODE, headers=headers)

    assert first.status_code == 200
    assert second.status_code == 429


async def test_email_change_code_cannot_sign_in(async_client, db_async, monkeypatch):
    user = await make_user(db_async)
    user.password_setup_pending = True
    await db_async.commit()
    headers = await _headers(db_async, user)
    sent = _capture_code_emails(monkeypatch)
    await async_client.post(START_CODE, headers=headers)
    _, code = sent[0]

    response = await async_client.post(
        "/api/v1/auth/email-code/verify",
        json={"email": user.email, "code": code},
    )

    assert response.status_code == 400


async def test_the_service_still_checks_the_proof_when_nothing_was_confirmed(
    db_async,
):
    """The route now needs a fresh "Confirm it's you" instead (#3083), but a direct
    caller that has not confirmed still has to prove the current sign-in."""
    user = await make_user(db_async)
    with pytest.raises(AppException) as refused:
        await service.update_user_me(
            session=db_async,
            current_user=user,
            user_in=UserUpdateMe(email=random_email()),
        )
    assert PROOF_DETAIL in str(refused.value)
