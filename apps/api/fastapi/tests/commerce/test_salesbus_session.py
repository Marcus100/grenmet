"""Salesbus app sessions on the commerce routes (ADR-0063, #2670).

A ``salesbus`` app session needs the Salesbus app role and an organisation entitled
to Salesbus as well as commerce. It reaches the picker, the product list and the
Salesbus routes; a Shop Keeper session reaches the first two but not the van routes.
"""

from datetime import timedelta

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.config import auth_settings
from src.auth.utils import create_access_token
from src.commerce.constants import APP_KEY
from src.organisations.models import MembershipRole, OrganisationApp
from tests.commerce.salesbus_support import ROUTES_URL
from tests.commerce.support import PRODUCTS_URL
from tests.events.roles import user_with_role
from tests.organisations.support import make_org

ME_URL = "/api/v1/commerce/me/organisations"


def _headers(user, org_id: str | None = None, app: str | None = None) -> dict[str, str]:
    token = create_access_token(
        user.id,
        timedelta(minutes=auth_settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        app=app,
    )
    headers = {"Authorization": f"Bearer {token}"}
    if org_id is not None:
        headers["X-Barrels-Organisation"] = org_id
    return headers


async def _entitled(db: AsyncSession, name: str, user, *apps: str):
    org = await make_org(db, name, members=((user, MembershipRole.OWNER),))
    for key in (APP_KEY, *apps):
        db.add(OrganisationApp(organisation_id=org.id, app_key=key, enabled=True))
    await db.commit()
    return org


async def test_salesbus_session_lists_only_organisations_entitled_to_salesbus(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "salesbus-member")
    both = await _entitled(db_async, "Vans Both", user, "salesbus")
    await _entitled(db_async, "Vans Commerce Only", user)

    resp = await async_client.get(ME_URL, headers=_headers(user, app="salesbus"))

    assert resp.status_code == 200, resp.text
    assert [row["id"] for row in resp.json()] == [both.id]


async def test_salesbus_session_reads_products_and_routes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "salesbus-member")
    org = await _entitled(db_async, "Vans Reader", user, "salesbus")
    headers = _headers(user, org.id, app="salesbus")

    products = await async_client.get(PRODUCTS_URL, headers=headers)
    routes = await async_client.get(ROUTES_URL, headers=headers)

    assert products.status_code == 200, products.text
    assert routes.status_code == 200, routes.text


async def test_salesbus_session_is_refused_where_salesbus_is_not_entitled(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "salesbus-member")
    org = await _entitled(db_async, "Vans No App", user)

    resp = await async_client.get(
        ROUTES_URL, headers=_headers(user, org.id, app="salesbus")
    )

    assert resp.status_code == 403, resp.text


async def test_salesbus_session_without_the_app_role_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, None)
    org = await _entitled(db_async, "Vans No Role", user, "salesbus")

    resp = await async_client.get(
        ROUTES_URL, headers=_headers(user, org.id, app="salesbus")
    )

    assert resp.status_code == 401, resp.text


async def test_shopkeeper_session_cannot_reach_the_van_routes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    org = await _entitled(db_async, "Vans Shop", user, "shopkeeper", "salesbus")

    resp = await async_client.get(
        ROUTES_URL, headers=_headers(user, org.id, app="shopkeeper")
    )

    assert resp.status_code == 401, resp.text
