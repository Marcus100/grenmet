"""Shared setup for the commerce tests: organisations entitled to the app."""

import uuid
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from src.commerce.constants import APP_KEY
from src.organisations import role_bundles
from src.organisations import service as org_service
from src.organisations.models import MembershipGrant, MembershipRole, OrganisationApp
from tests.factories import make_user
from tests.organisations.support import headers_for, make_org

PRODUCTS_URL = "/api/v1/commerce/org/products"


async def entitled_org(
    db: AsyncSession,
    name: str,
    *,
    role: MembershipRole = MembershipRole.OWNER,
) -> tuple[Any, Any]:
    """An active organisation entitled to Commerce, with one member of ``role``.

    ``make_org(apps=...)`` refuses keys that are not in the entitlement catalogue,
    so the entitlement row is written directly (see ``src/commerce/AGENTS.md``).
    """
    user = await make_user(db)
    org = await make_org(db, name, members=((user, role),))
    db.add(OrganisationApp(organisation_id=org.id, app_key=APP_KEY, enabled=True))
    await db.commit()
    return user, org


def org_headers(user: Any, org: Any, **extra: str) -> dict[str, str]:
    return {**headers_for(user, org.id), **extra}


async def create_product(
    client: Any, user: Any, org: Any, name: str = "Milk 1L"
) -> dict[str, Any]:
    resp = await client.post(
        PRODUCTS_URL,
        headers=org_headers(user, org, **{"Idempotency-Key": f"key-{name}"}),
        json={"name": name, "base_unit": "each"},
    )
    assert resp.status_code == 201, resp.text
    body: dict[str, Any] = resp.json()
    return body


def install_test_role_bundles(monkeypatch: Any) -> dict[str, frozenset[str]]:
    """Let tests give a member exact commerce keys without a product role bundle.

    Commerce has no role bundle yet (a product decision), so tests register one
    per member under a unique ``role_key``. The lookup falls back to the real
    bundles for every other key.
    """
    registry: dict[str, frozenset[str]] = {}
    original = role_bundles.bundle_keys

    def lookup(role_key: str) -> frozenset[str] | None:
        return registry.get(role_key, original(role_key))

    monkeypatch.setattr(role_bundles, "bundle_keys", lookup)
    return registry


async def keyed_member(
    db: AsyncSession,
    org: Any,
    registry: dict[str, frozenset[str]],
    keys: frozenset[str],
) -> Any:
    """An active member of ``org`` (role ``member``) who holds exactly ``keys``."""
    user = await make_user(db)
    membership = await org_service.add_member(
        db,
        organisation_id=org.id,
        user_id=user.id,
        role=MembershipRole.MEMBER,
    )
    role_key = f"test-{uuid.uuid4().hex[:12]}"
    registry[role_key] = keys
    db.add(
        MembershipGrant(
            id=uuid.uuid4().hex,
            membership_id=membership.id,
            organisation_id=org.id,
            role_key=role_key,
            granted_by=None,
        )
    )
    await db.commit()
    return user
