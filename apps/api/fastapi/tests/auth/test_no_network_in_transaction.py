"""Issue #2842: auth mail is never sent while a database transaction is open.

The fake senders assert, from inside the send, that the session the service used has
no open transaction, so no connection or row lock is held while the provider answers.
"""

from typing import Any

import pytest
from fakeredis import FakeAsyncRedis
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

from src.auth import modern_service
from src.auth.lockout import LoginLockout
from src.auth.modern_models import AuthChallenge
from src.auth.modern_schemas import EmailRequest
from src.database import async_session_factory
from src.db_io import assert_no_open_transaction
from tests.factories import make_user


def _open_limit(prefix: str) -> LoginLockout:
    return LoginLockout(
        redis_url=None,
        max_attempts=100,
        lockout_seconds=60,
        window_seconds=60,
        client=FakeAsyncRedis(decode_responses=True),
        prefix=prefix,
    )


@pytest.fixture(autouse=True)
def _limits(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        modern_service, "password_setup_ip_limit", _open_limit("t-2842-ip")
    )
    monkeypatch.setattr(
        modern_service, "password_setup_send_limit", _open_limit("t-2842-send")
    )


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "headers": [],
            "client": ("127.0.0.1", 1),
            "server": ("t", 80),
            "path": "/x",
        }
    )


async def _setup_links(db: AsyncSession, user_id: Any) -> list[str]:
    return list(
        (
            await db.scalars(
                select(AuthChallenge.token_hash)
                .where(
                    AuthChallenge.user_id == user_id,
                    AuthChallenge.purpose == "email",
                )
                .execution_options(populate_existing=True)
            )
        ).all()
    )


async def _older_link(db: AsyncSession, user: Any) -> str:
    token = await modern_service.issue(
        db, "email", user_id=user.id, data={"email": user.email}
    )
    await db.commit()
    return modern_service.digest(token)


async def test_an_administrators_resend_mails_with_no_transaction_open(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = await make_user(db_async)
    older = await _older_link(db_async, user)
    sent: list[str] = []

    async with async_session_factory() as session:

        def send(**kwargs: Any) -> None:
            assert_no_open_transaction(session)
            sent.append(kwargs["email_to"])

        monkeypatch.setattr(modern_service, "send_email", send)
        await modern_service.email_request(
            _request(), session, EmailRequest(email=user.email), await_delivery=True
        )

    assert sent == [user.email]
    links = await _setup_links(db_async, user.id)
    assert len(links) == 1
    assert links != [older]


async def test_an_undelivered_resend_keeps_the_older_link(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = await make_user(db_async)
    older = await _older_link(db_async, user)

    async with async_session_factory() as session:

        def broken(**_kwargs: Any) -> None:
            assert_no_open_transaction(session)
            raise RuntimeError("provider down")

        monkeypatch.setattr(modern_service, "send_email", broken)
        with pytest.raises(modern_service.VerificationDeliveryError):
            await modern_service.email_request(
                _request(),
                session,
                EmailRequest(email=user.email),
                await_delivery=True,
            )

    assert await _setup_links(db_async, user.id) == [older]
