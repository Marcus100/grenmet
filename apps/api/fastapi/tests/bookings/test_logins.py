"""Inviting staff to a Bookings business needs a login slot (#3460)."""

import uuid

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.billing.models import AppSubscription, Plan, PlanPrice
from src.bookings import logins
from src.organisations import service
from src.organisations.models import (
    EntitlementSource,
    MembershipRole,
    PlatformOrganisation,
)
from tests.factories import make_user
from tests.organisations.support import headers_for, make_org

API = "/api/v1/organisations"
PLAN = "bookings-monthly"


@pytest.mark.parametrize(
    ("statuses", "count", "reason"),
    [
        ({"active"}, 1, None),
        ({"active"}, 40, None),
        ({"past_due"}, 1, "past_due"),
        ({"past_due"}, 0, "past_due"),
        ({"canceled", "past_due"}, 3, "past_due"),
        (set(), 0, None),
        (set(), 1, "subscription_required"),
        ({"incomplete"}, 1, "subscription_required"),
        ({"canceled"}, 2, "subscription_required"),
    ],
)
def test_refusal_reason(statuses: set[str], count: int, reason: str | None) -> None:
    assert logins.refusal_reason(statuses=statuses, logins=count) == reason


async def _business(
    db: AsyncSession, *, source: EntitlementSource | None, status: str | None
) -> tuple[object, PlatformOrganisation]:
    owner = await make_user(db)
    org = await make_org(db, "Slot Co", members=((owner, MembershipRole.OWNER),))
    if source is not None:
        await service.set_app_enabled(
            db, organisation_id=org.id, app_key="bookings", enabled=True, source=source
        )
    if status is not None:
        if await db.get(Plan, PLAN) is None:
            db.add(
                Plan(
                    key=PLAN,
                    app_key="bookings",
                    interval="month",
                    active=True,
                    name="Bookings monthly",
                )
            )
            db.add(PlanPrice(plan_key=PLAN, currency="XCD", amount_minor=2000))
            await db.flush()
        db.add(
            AppSubscription(
                id=uuid.uuid4(),
                organisation_id=org.id,
                plan_key=PLAN,
                app_key="bookings",
                channel="stripe",
                currency="XCD",
                status=status,
                stripe_subscription_id=f"sub_test_{uuid.uuid4().hex[:8]}",
            )
        )
    await db.commit()
    return owner, org


async def _invite(
    client: httpx.AsyncClient, owner: object, org: PlatformOrganisation, email: str
) -> httpx.Response:
    return await client.post(
        f"{API}/{org.id}/invitations",
        json={"email": email, "role": "member"},
        headers=headers_for(owner, org.id),
    )


async def test_a_paying_business_may_invite_without_a_cap(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await _business(
        db_async, source=EntitlementSource.SUBSCRIPTION, status="active"
    )

    for n in range(3):
        response = await _invite(async_client, owner, org, f"staff{n}@example.com")
        assert response.status_code == 201


async def test_a_past_due_business_cannot_invite(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await _business(
        db_async, source=EntitlementSource.SUBSCRIPTION, status="past_due"
    )

    response = await _invite(async_client, owner, org, "late@example.com")

    assert response.status_code == 402
    body = response.json()
    assert body["code"] == "LOGINS_REQUIRED"
    assert body["reason"] == "past_due"


async def test_a_trial_business_has_one_login(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await _business(db_async, source=EntitlementSource.TRIAL, status=None)

    response = await _invite(async_client, owner, org, "trial@example.com")

    assert response.status_code == 402
    assert response.json()["code"] == "LOGINS_REQUIRED"
    assert response.json()["reason"] == "subscription_required"


async def test_a_refused_invite_writes_nothing(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await _business(db_async, source=EntitlementSource.TRIAL, status=None)

    await _invite(async_client, owner, org, "none@example.com")
    pending = await async_client.get(
        f"{API}/{org.id}/invitations", headers=headers_for(owner, org.id)
    )

    assert pending.status_code == 200
    assert pending.json() == []


@pytest.mark.parametrize("status", [None, "canceled"])
async def test_a_manual_grant_is_grandfathered(
    async_client: httpx.AsyncClient, db_async: AsyncSession, status: str | None
) -> None:
    owner, org = await _business(
        db_async, source=EntitlementSource.MANUAL, status=status
    )

    response = await _invite(async_client, owner, org, "old@example.com")

    assert response.status_code == 201


async def test_an_organisation_without_bookings_is_not_checked(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await _business(db_async, source=None, status=None)

    response = await _invite(async_client, owner, org, "other@example.com")

    assert response.status_code == 201
