"""Registering an HR organisation behind its own global key (#3424 B10). RED until built.

``POST /hr/organisations`` was superuser-only. It now needs ``hr.organisations.create``;
a superuser holds every global key, and an administrator can be given just this action.
"""

from datetime import timedelta

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.config import auth_settings
from src.auth.utils import create_access_token
from tests.factories import make_role_with_permission, make_user

PATH = "/api/v1/hr/organisations"
PAYLOAD = {"id": "keyed_employer", "code": "KEYEMP", "name": "Keyed Employer"}


async def _headers(db: AsyncSession, *keys: str) -> dict[str, str]:
    user = await make_user(db)
    if keys:
        role, _ = await make_role_with_permission(db, *keys)
        user.roles = [role]
        await db.commit()
    token = create_access_token(
        user.id,
        expires_delta=timedelta(minutes=auth_settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    )
    return {"Authorization": f"Bearer {token}"}


async def test_a_superuser_still_registers_an_organisation(
    async_client: httpx.AsyncClient, superuser_token_headers_async: dict[str, str]
) -> None:
    response = await async_client.post(
        PATH, headers=superuser_token_headers_async, json=PAYLOAD
    )
    assert response.status_code == 201, response.text


async def test_a_user_without_the_key_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    response = await async_client.post(
        PATH, headers=await _headers(db_async), json=PAYLOAD
    )
    assert response.status_code == 403


async def test_a_user_with_only_this_key_registers_one(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    headers = await _headers(db_async, "hr.organisations.create")
    response = await async_client.post(PATH, headers=headers, json=PAYLOAD)
    assert response.status_code == 201, response.text
    # The key is for creating only: renaming stays superuser-only.
    renamed = await async_client.patch(
        f"{PATH}/{PAYLOAD['id']}", headers=headers, json={"name": "Renamed"}
    )
    assert renamed.status_code == 403
