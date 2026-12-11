"""Platform payments routes behind their own global keys (#3424 B5). RED until built.

The admin reads and the payout were superuser-only. The reads now need
``payments.admin.read`` and the payout ``payments.payouts.create`` (with a step-up for
anyone who is not a superuser). A superuser holds every global key, so nothing changes
for them, and an administrator can be given just one action through a role.
"""

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from tests.auth.test_sign_in_setup import encryption_keys as encryption_keys
from tests.auth.test_sign_in_setup import mfa_headers
from tests.factories import make_role_with_permission, make_user

BASE = "/api/v1/payments/admin"
DATES = "start_date=2026-12-01&end_date=2026-12-02"
READ = "payments.admin.read"
PAYOUT = "payments.payouts.create"
ACTIONS = (
    ("intents", "GET", f"{BASE}/intents", READ, None),
    ("ledger", "GET", f"{BASE}/ledger", READ, None),
    ("balances", "GET", f"{BASE}/balances", READ, None),
    ("reconciliation", "GET", f"{BASE}/reconciliation?{DATES}", READ, None),
    ("reconciliation_csv", "GET", f"{BASE}/reconciliation.csv?{DATES}", READ, None),
    ("payout", "POST", f"{BASE}/payouts", PAYOUT, {}),
)


async def _headers(db: AsyncSession, *keys: str) -> dict[str, str]:
    """A non-superuser holding ``keys`` through a role, on a session that passed MFA."""
    user = await make_user(db)
    if keys:
        role, _ = await make_role_with_permission(db, *keys)
        user.roles = [role]
        await db.commit()
    return await mfa_headers(db, user, verified=True)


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
    _ = key
    response = await async_client.request(
        method, path, headers=superuser_token_headers_async, json=body
    )
    assert response.status_code not in (401, 403), name


@pytest.mark.usefixtures("encryption_keys")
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
    _ = key
    headers = await _headers(db_async)
    response = await async_client.request(method, path, headers=headers, json=body)
    assert response.status_code == 403, name


@pytest.mark.usefixtures("encryption_keys")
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
    other = PAYOUT if key == READ else READ
    other_path = next(p for n, _, p, k, _ in ACTIONS if k == other)
    other_method = "POST" if other == PAYOUT else "GET"
    refused = await async_client.request(
        other_method, other_path, headers=headers, json={} if other == PAYOUT else None
    )
    assert refused.status_code == 403, name
