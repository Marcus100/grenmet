"""Granting the van driver role through the real team routes (ADR-0044, ADR-0063)."""

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations import service as org_service
from src.organisations.models import Membership, MembershipRole
from tests.commerce.support import entitled_org, org_headers
from tests.factories import make_user
from tests.organisations.support import headers_for
from tests.salesbus.salesbus_support import ROUTES_URL

TEAM = "/api/v1/organisations/org"
ROLE = "commerce-van-driver"


async def _member(db: AsyncSession, org, role=MembershipRole.MEMBER):
    user = await make_user(db)
    await org_service.add_member(db, organisation_id=org.id, user_id=user.id, role=role)
    await db.commit()
    return user


async def _membership_id(db: AsyncSession, org, user) -> str:
    row = await db.scalar(
        select(Membership).where(
            Membership.organisation_id == org.id, Membership.user_id == user.id
        )
    )
    assert row is not None
    return row.id


async def _grant(client, actor, header_org, target_mid):
    return await client.post(
        f"{TEAM}/members/{target_mid}/grants",
        json={"role_key": ROLE},
        headers=headers_for(actor, header_org.id),
    )


async def test_an_owner_grants_the_driver_role_and_it_works(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Grant Co")
    driver = await _member(db_async, org)
    mid = await _membership_id(db_async, org, driver)
    before = await async_client.get(ROUTES_URL, headers=org_headers(driver, org))
    assert before.status_code in {403, 404}

    resp = await _grant(async_client, owner, org, mid)

    assert resp.status_code == 201, resp.text
    after = await async_client.get(ROUTES_URL, headers=org_headers(driver, org))
    assert after.status_code == 200


async def test_a_driver_cannot_grant_the_role_to_anyone(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Driver No Grant Co")
    driver = await _member(db_async, org)
    colleague = await _member(db_async, org)
    assert (
        await _grant(
            async_client, owner, org, await _membership_id(db_async, org, driver)
        )
    ).status_code == 201

    to_colleague = await _grant(
        async_client, driver, org, await _membership_id(db_async, org, colleague)
    )
    to_self = await _grant(
        async_client, driver, org, await _membership_id(db_async, org, driver)
    )

    assert to_colleague.status_code == 403
    assert to_self.status_code == 403


async def test_an_owner_cannot_grant_the_role_to_themselves(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Self Grant Co")

    resp = await _grant(
        async_client, owner, org, await _membership_id(db_async, org, owner)
    )

    assert resp.status_code == 403


async def test_another_organisations_admin_cannot_grant_into_this_one(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    _, org = await entitled_org(db_async, "Victim Grant Co")
    victim = await _member(db_async, org)
    mid = await _membership_id(db_async, org, victim)
    outsider, foreign = await entitled_org(
        db_async, "Foreign Grant Co", role=MembershipRole.ADMIN
    )

    from_own_org = await _grant(async_client, outsider, foreign, mid)
    naming_victim_org = await _grant(async_client, outsider, org, mid)

    assert from_own_org.status_code == 404
    assert naming_victim_org.status_code in {403, 404}
    after = await async_client.get(ROUTES_URL, headers=org_headers(victim, org))
    assert after.status_code in {403, 404}
