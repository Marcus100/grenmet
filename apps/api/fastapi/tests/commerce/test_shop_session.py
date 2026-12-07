"""Shop Keeper app sessions on the commerce routes and the /commerce/me picker (ADR-0063).

An account session behaves as before. A ``shopkeeper`` app session needs the
Shop Keeper app role and an organisation entitled to Shop Keeper as well as commerce.
"""

from datetime import timedelta

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.config import auth_settings
from src.auth.utils import create_access_token
from src.commerce.constants import APP_KEY
from src.organisations.models import MembershipRole, OrganisationApp
from tests.commerce.support import PRODUCTS_URL, entitled_org
from tests.events.roles import user_with_role
from tests.organisations.support import make_org

ME_URL = "/api/v1/commerce/me/organisations"


def _token(user, app: str | None = None) -> str:
    return create_access_token(
        user.id,
        timedelta(minutes=auth_settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        app=app,
    )


def _headers(user, org_id: str | None = None, app: str | None = None) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {_token(user, app)}"}
    if org_id is not None:
        headers["X-Barrels-Organisation"] = org_id
    return headers


async def _enable(db: AsyncSession, org, app_key: str) -> None:
    db.add(OrganisationApp(organisation_id=org.id, app_key=app_key, enabled=True))
    await db.commit()


async def test_me_lists_only_my_memberships_with_my_role(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, None)
    mine_owner = await make_org(
        db_async, "Owned Shop", members=((user, MembershipRole.OWNER),)
    )
    mine_member = await make_org(
        db_async, "Staffed Shop", members=((user, MembershipRole.MEMBER),)
    )
    for org in (mine_owner, mine_member):
        await _enable(db_async, org, APP_KEY)
    _, someone_elses = await entitled_org(db_async, "Not My Shop")

    resp = await async_client.get(ME_URL, headers=_headers(user))

    assert resp.status_code == 200, resp.text
    assert resp.json() == [
        {"id": mine_owner.id, "name": "Owned Shop", "role": "owner"},
        {"id": mine_member.id, "name": "Staffed Shop", "role": "member"},
    ]
    assert someone_elses.id not in {row["id"] for row in resp.json()}


async def test_me_leaves_out_organisations_without_commerce(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, None)
    await make_org(db_async, "No Commerce", members=((user, MembershipRole.OWNER),))

    resp = await async_client.get(ME_URL, headers=_headers(user))

    assert resp.status_code == 200, resp.text
    assert resp.json() == []


async def test_shop_session_lists_only_organisations_entitled_to_shopkeeper(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    both = await make_org(
        db_async, "Both Apps", members=((user, MembershipRole.OWNER),)
    )
    await _enable(db_async, both, APP_KEY)
    await _enable(db_async, both, "shopkeeper")
    commerce_only = await make_org(
        db_async, "Commerce Only", members=((user, MembershipRole.OWNER),)
    )
    await _enable(db_async, commerce_only, APP_KEY)

    session_resp = await async_client.get(
        ME_URL, headers=_headers(user, app="shopkeeper")
    )
    account_resp = await async_client.get(ME_URL, headers=_headers(user))

    assert [row["id"] for row in session_resp.json()] == [both.id]
    assert {row["id"] for row in account_resp.json()} == {both.id, commerce_only.id}


async def test_shop_session_reads_products_of_an_entitled_organisation(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    org = await make_org(db_async, "Till Shop", members=((user, MembershipRole.OWNER),))
    await _enable(db_async, org, APP_KEY)
    await _enable(db_async, org, "shopkeeper")

    resp = await async_client.get(
        PRODUCTS_URL, headers=_headers(user, org.id, app="shopkeeper")
    )

    assert resp.status_code == 200, resp.text
    assert resp.json()["data"] == []


async def test_shop_session_is_refused_where_shopkeeper_is_not_entitled(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    org = await make_org(
        db_async, "Commerce Only 2", members=((user, MembershipRole.OWNER),)
    )
    await _enable(db_async, org, APP_KEY)

    resp = await async_client.get(
        PRODUCTS_URL, headers=_headers(user, org.id, app="shopkeeper")
    )

    assert resp.status_code == 403, resp.text


async def test_shop_session_without_the_app_role_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, None)
    org = await make_org(db_async, "No Role", members=((user, MembershipRole.OWNER),))
    await _enable(db_async, org, APP_KEY)
    await _enable(db_async, org, "shopkeeper")

    resp = await async_client.get(
        PRODUCTS_URL, headers=_headers(user, org.id, app="shopkeeper")
    )

    assert resp.status_code == 401, resp.text


@pytest.mark.parametrize("app", ["ticketing", "events"])
async def test_other_app_sessions_are_refused(
    app: str, async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await user_with_role(db_async, "shopkeeper-member")
    org = await make_org(db_async, "Refused", members=((user, MembershipRole.OWNER),))
    await _enable(db_async, org, APP_KEY)
    await _enable(db_async, org, "shopkeeper")

    me = await async_client.get(ME_URL, headers=_headers(user, app=app))
    products = await async_client.get(
        PRODUCTS_URL, headers=_headers(user, org.id, app=app)
    )

    assert me.status_code == 401, me.text
    assert products.status_code == 401, products.text
