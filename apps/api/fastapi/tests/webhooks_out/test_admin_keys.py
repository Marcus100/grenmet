"""Platform-wide webhooks routes behind their own global keys (#3424 B10). RED until built.

``GET /webhooks-out/admin/endpoints`` and ``POST .../{id}/disable`` were superuser-only.
Each now needs one global key (``webhooks.admin.read``, ``webhooks.admin.disable``); a
superuser holds every global key, so nothing changes for them, and an administrator can
be given just one action through a role.
"""

from datetime import timedelta

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.config import auth_settings
from src.auth.utils import create_access_token
from tests.factories import make_role_with_permission, make_user

BASE = "/api/v1/webhooks-out/admin/endpoints"
MISSING = "whe_" + "0" * 32
ACTIONS = (
    ("list", "GET", BASE, "webhooks.admin.read", None),
    (
        "disable",
        "POST",
        f"{BASE}/{MISSING}/disable",
        "webhooks.admin.disable",
        {"reason": "Receiving endpoint is abusive"},
    ),
)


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


@pytest.mark.parametrize(("name", "method", "path", "key", "body"), ACTIONS)
async def test_superuser_still_reaches_the_action(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
    name: str,
    method: str,
    path: str,
    key: str,
    body: dict | None,
) -> None:
    response = await async_client.request(
        method, path, headers=superuser_token_headers_async, json=body
    )
    assert response.status_code not in (401, 403), name


@pytest.mark.parametrize(("name", "method", "path", "key", "body"), ACTIONS)
async def test_a_user_without_the_key_is_refused(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    name: str,
    method: str,
    path: str,
    key: str,
    body: dict | None,
) -> None:
    headers = await _headers(db_async)
    response = await async_client.request(method, path, headers=headers, json=body)
    assert response.status_code == 403, name


@pytest.mark.parametrize(("name", "method", "path", "key", "body"), ACTIONS)
async def test_a_user_with_only_this_key_reaches_it_and_not_the_other(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    name: str,
    method: str,
    path: str,
    key: str,
    body: dict | None,
) -> None:
    headers = await _headers(db_async, key)
    response = await async_client.request(method, path, headers=headers, json=body)
    assert response.status_code not in (401, 403), name
    for other_name, other_method, other_path, other_key, other_body in ACTIONS:
        if other_key == key:
            continue
        refused = await async_client.request(
            other_method, other_path, headers=headers, json=other_body
        )
        assert refused.status_code == 403, other_name
