"""Access tokens die with their session (break-test 28 Nov 2026, ASVS 7.4.1).

Before this, logout, "sign out everywhere" and a password reset ended the
session but every access token already issued kept working until it expired.
"""

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.schemas import UserCreate
from src.auth.service import create_user, set_password
from src.config import settings
from tests.utils.utils import random_email, random_lower_string

BASE = f"{settings.API_V1_STR}/auth"
PASSWORD = "token-revocation-pw"


async def _account(db_async: AsyncSession):
    return await create_user(
        session=db_async,
        user_create=UserCreate(
            email=random_email(),
            username=f"tokrev_{random_lower_string()[:12]}",
            password=PASSWORD,
            first_name="Token",
            last_name="Revocation",
        ),
    )


async def _sign_in(client: httpx.AsyncClient, email: str) -> dict[str, str]:
    response = await client.post(
        f"{BASE}/sessions", json={"email": email, "password": PASSWORD}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    return {"access": body["access_token"], "session": body["session_token"]}


async def _me(client: httpx.AsyncClient, access: str) -> int:
    response = await client.get(
        f"{BASE}/users/me", headers={"Authorization": f"Bearer {access}"}
    )
    return response.status_code


@pytest.mark.asyncio
async def test_logout_ends_the_access_token(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await _account(db_async)
    tokens = await _sign_in(async_client, user.email)
    assert await _me(async_client, tokens["access"]) == 200
    response = await async_client.post(
        f"{BASE}/sessions/logout", json={"session_token": tokens["session"]}
    )
    assert response.status_code == 200
    assert await _me(async_client, tokens["access"]) == 401


@pytest.mark.asyncio
async def test_sign_out_everywhere_ends_other_devices_tokens(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await _account(db_async)
    first = await _sign_in(async_client, user.email)
    second = await _sign_in(async_client, user.email)
    response = await async_client.post(
        f"{BASE}/sessions/logout-all", json={"session_token": first["session"]}
    )
    assert response.status_code == 200
    assert await _me(async_client, first["access"]) == 401
    assert await _me(async_client, second["access"]) == 401


@pytest.mark.asyncio
async def test_password_change_ends_existing_tokens(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await _account(db_async)
    tokens = await _sign_in(async_client, user.email)
    await set_password(session=db_async, user=user, new_password="a-new-password-1")
    assert await _me(async_client, tokens["access"]) == 401


@pytest.mark.asyncio
async def test_live_session_token_still_works(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await _account(db_async)
    first = await _sign_in(async_client, user.email)
    second = await _sign_in(async_client, user.email)
    await async_client.post(
        f"{BASE}/sessions/logout", json={"session_token": first["session"]}
    )
    assert await _me(async_client, second["access"]) == 200


@pytest.mark.asyncio
async def test_token_naming_another_users_session_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    from datetime import timedelta

    from src.auth.utils import create_access_token

    owner = await _account(db_async)
    other = await _account(db_async)
    tokens = await _sign_in(async_client, owner.email)
    exchanged = await async_client.post(
        f"{BASE}/sessions/access-token", json={"session_token": tokens["session"]}
    )
    assert exchanged.status_code == 200, exchanged.text
    session_id = exchanged.json()["session"]["id"]
    # The owner's own token for that session works, so the refusal below is
    # the ownership check, not a malformed claim.
    assert await _me(async_client, tokens["access"]) == 200
    forged = create_access_token(
        other.id, timedelta(minutes=5), session_id=str(session_id)
    )
    assert await _me(async_client, forged) == 401


async def _password_grant(client: httpx.AsyncClient, email: str) -> str:
    response = await client.post(
        f"{BASE}/token", data={"username": email, "password": PASSWORD}
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


@pytest.mark.asyncio
async def test_password_grant_token_ends_with_sign_out_everywhere(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    """#2184: a POST /auth/token token used to carry no sid and outlive this."""
    user = await _account(db_async)
    grant = await _password_grant(async_client, user.email)
    assert await _me(async_client, grant) == 200
    web = await _sign_in(async_client, user.email)
    response = await async_client.post(
        f"{BASE}/sessions/logout-all", json={"session_token": web["session"]}
    )
    assert response.status_code == 200
    assert await _me(async_client, grant) == 401


@pytest.mark.asyncio
async def test_password_grant_token_ends_with_a_password_change(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await _account(db_async)
    grant = await _password_grant(async_client, user.email)
    await set_password(session=db_async, user=user, new_password="a-new-password-1")
    assert await _me(async_client, grant) == 401
