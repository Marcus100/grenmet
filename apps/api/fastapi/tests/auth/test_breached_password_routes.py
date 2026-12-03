"""The routes that take a new password refuse a breached one before anything changes (#2422).

The range API is mocked and answers for whatever password is asked about, so the
test does not depend on a real breach list. A clean password is answered with an
empty range (not listed).
"""

import hashlib
import uuid
from datetime import timedelta

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import breached_passwords
from src.auth.config import auth_settings
from src.auth.utils import create_access_token, verify_password
from tests.factories import make_user

PASSWORD_ROUTE = "/api/v1/auth/users/me/password"
CREATE_ROUTE = "/api/v1/auth/users"
CURRENT = "password123"
BREACHED = "breached-passphrase-2026"
CLEAN = "a-fresh-unlisted-phrase-7"


def _digest(password: str) -> str:
    return (
        hashlib.sha1(password.encode("utf-8"), usedforsecurity=False)
        .hexdigest()
        .upper()
    )


@pytest.fixture
def breach_check(monkeypatch: pytest.MonkeyPatch) -> None:
    """The check is on, and the range API lists BREACHED only."""
    monkeypatch.setattr(auth_settings, "BREACH_CHECK_ENABLED", True)
    breached = _digest(BREACHED)

    def handler(request: httpx.Request) -> httpx.Response:
        prefix = request.url.path.rsplit("/", 1)[-1]
        if prefix == breached[:5]:
            return httpx.Response(200, text=f"{breached[5:]}:12\r\nFFFFFF:0\r\n")
        return httpx.Response(200, text="")

    monkeypatch.setattr(breached_passwords, "_transport", httpx.MockTransport(handler))


def _headers(user_id: uuid.UUID) -> dict[str, str]:
    return {
        "Authorization": "Bearer " + create_access_token(user_id, timedelta(minutes=5))
    }


@pytest.mark.usefixtures("breach_check")
async def test_password_change_refuses_a_breached_password(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await make_user(db_async, password=CURRENT)
    before = user.hashed_password
    response = await async_client.patch(
        PASSWORD_ROUTE,
        headers=_headers(user.id),
        json={"current_password": CURRENT, "new_password": BREACHED},
    )
    assert response.status_code == 400, response.text
    assert "data breach" in response.json()["detail"]
    await db_async.refresh(user)
    assert user.hashed_password == before


@pytest.mark.usefixtures("breach_check")
async def test_password_change_accepts_an_unlisted_password(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await make_user(db_async, password=CURRENT)
    response = await async_client.patch(
        PASSWORD_ROUTE,
        headers=_headers(user.id),
        json={"current_password": CURRENT, "new_password": CLEAN},
    )
    assert response.status_code == 200, response.text
    await db_async.refresh(user)
    assert verify_password(CLEAN, user.hashed_password)


@pytest.mark.usefixtures("breach_check", "db_async")
async def test_admin_created_account_refuses_a_breached_password(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    response = await async_client.post(
        CREATE_ROUTE,
        headers=superuser_token_headers_async,
        json={
            "email": f"breach-{uuid.uuid4().hex[:8]}@example.com",
            "username": f"breach_{uuid.uuid4().hex[:8]}",
            "password": BREACHED,
            "first_name": "Test",
            "last_name": "User",
            "is_superuser": False,
        },
    )
    assert response.status_code == 400, response.text
    assert "data breach" in response.json()["detail"]
