"""Password recovery is capped per mailbox and per client address (issue #2342).

The same caps as emailed codes: five mails per mailbox an hour, twenty requests per
client address an hour. Past a cap nothing is sent and the reply never changes, and
the reply is the same for known and unknown addresses.
"""

import httpx
import pytest
from fakeredis import FakeAsyncRedis
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import lockout
from src.auth.lockout import LoginLockout
from src.auth.routers import login
from src.main import app
from tests.factories import make_user

RECOVERY = "/api/v1/auth/password/recovery"


def _limit(prefix: str, max_attempts: int) -> LoginLockout:
    return LoginLockout(
        redis_url=None,
        max_attempts=max_attempts,
        lockout_seconds=3600,
        window_seconds=3600,
        client=FakeAsyncRedis(decode_responses=True),
        prefix=prefix,
    )


@pytest.fixture(autouse=True)
def recovery_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    from src.rate_limit import limiter

    monkeypatch.setattr(limiter, "enabled", False)
    monkeypatch.setattr(
        login, "password_recovery_send_limit", _limit("recoverysend", 5)
    )
    monkeypatch.setattr(login, "password_recovery_ip_limit", _limit("recoveryip", 20))


@pytest.fixture
def mailed(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    sent: list[str] = []

    async def deliver(*, email_to: str, **_: str) -> None:
        sent.append(email_to)

    monkeypatch.setattr(login, "_deliver_reset_email", deliver)
    return sent


async def _recover(address: str, email: str) -> httpx.Response:
    transport = httpx.ASGITransport(app=app, client=(address, 50000))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.post(RECOVERY, json={"email": email})


def test_the_real_caps_match_emailed_codes() -> None:
    assert lockout.password_recovery_send_limit._max == 5
    assert lockout.password_recovery_send_limit._window == 3600
    assert lockout.password_recovery_ip_limit._max == 20
    assert lockout.password_recovery_ip_limit._window == 3600


async def test_mailbox_cap_stops_mail_and_keeps_the_reply(
    db_async: AsyncSession, mailed: list[str]
) -> None:
    user = await make_user(db_async)
    replies = []
    for n in range(7):
        response = await _recover(f"198.51.100.{n}", user.email)
        replies.append((response.status_code, response.json()))
    assert mailed == [user.email] * 5
    assert len(set(map(str, replies))) == 1
    assert replies[0][0] == 200


async def test_mailbox_cap_ignores_case_and_plus_tags(
    db_async: AsyncSession, mailed: list[str]
) -> None:
    user = await make_user(db_async)
    local, _, domain = user.email.partition("@")
    for n in range(5):
        await _recover("198.51.100.20", f"{local}+{n}@{domain}".upper())
    await _recover("198.51.100.21", user.email)
    # The plus-tagged forms are unknown addresses (no mail), but they count against
    # the one mailbox, so the real address is capped too.
    assert mailed == []


async def test_address_cap_stops_mail_and_keeps_the_reply(
    db_async: AsyncSession, mailed: list[str]
) -> None:
    users = [await make_user(db_async) for _ in range(21)]
    replies = []
    for user in users:
        response = await _recover("203.0.113.9", user.email)
        replies.append((response.status_code, response.json()))
    assert mailed == [user.email for user in users[:20]]
    assert len(set(map(str, replies))) == 1


async def test_known_and_unknown_addresses_get_the_same_reply(
    db_async: AsyncSession, mailed: list[str]
) -> None:
    user = await make_user(db_async)
    known = await _recover("198.51.100.30", user.email)
    unknown = await _recover("198.51.100.31", "nobody-2342@example.com")
    assert known.status_code == unknown.status_code == 200
    assert known.json() == unknown.json()
    assert known.headers.get("content-type") == unknown.headers.get("content-type")
    assert mailed == [user.email]
