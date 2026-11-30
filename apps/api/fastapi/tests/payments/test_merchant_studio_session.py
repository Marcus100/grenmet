"""The WiPay account routes accept the bookings app's session (Bookings Studio), for the
organisation's owner or admin only (#1671, coordinator follow-up). A member is refused,
and a PUT that leaves the account number out, or sends it blank, keeps the stored one."""

import uuid
from datetime import timedelta

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.config import auth_settings
from src.auth.models import User
from src.auth.utils import create_access_token
from src.organisations.models import MembershipRole, PlatformOrganisation
from src.payments import merchant_accounts
from tests.events.roles import user_with_role
from tests.organisations.support import headers_for, make_org
from tests.payments import wipay_support
from tests.payments.wipay_support import WIPAY_ACCOUNT_NUMBER, WIPAY_API_KEY

# The fixture lives in wipay_support; bound here by name (as the bookings WiPay tests do).
wipay_env = wipay_support.wipay_env
org_secret_keys = wipay_support.org_secret_keys

ACCOUNTS = "/api/v1/payments/org/merchant-accounts"
WIPAY = f"{ACCOUNTS}/wipay"


def _studio_headers(user_id: uuid.UUID, organisation_id: str) -> dict[str, str]:
    """A bookings-app session, as the Bookings Studio sends it."""
    token = create_access_token(
        user_id,
        timedelta(minutes=auth_settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        app="bookings",
    )
    return {
        "Authorization": f"Bearer {token}",
        "X-Barrels-Organisation": organisation_id,
    }


async def _org(
    db: AsyncSession, role: MembershipRole
) -> tuple[User, PlatformOrganisation]:
    # A bookings-app session needs the app's access permission (as in test_app_token_access).
    user = await user_with_role(db, "bookings-member")
    org = await make_org(
        db,
        f"Studio {uuid.uuid4().hex[:6]}",
        members=((user, role),),
        apps=("bookings", "payments"),
    )
    return user, org


def _body(**changes: object) -> dict[str, object]:
    body: dict[str, object] = {
        "environment": "sandbox",
        "enabled": True,
        "account_number": WIPAY_ACCOUNT_NUMBER,
        "api_key": WIPAY_API_KEY,
    }
    body.update(changes)
    return body


async def _stored(db: AsyncSession, organisation_id: str) -> dict[str, str]:
    row = await merchant_accounts._row(db, organisation_id)
    assert row is not None
    return merchant_accounts._read(row)


@pytest.mark.usefixtures("wipay_env")
async def test_a_bookings_session_admin_reads_and_saves_the_wipay_account(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    admin, org = await _org(db_async, MembershipRole.ADMIN)
    headers = _studio_headers(admin.id, org.id)
    listed = await async_client.get(ACCOUNTS, headers=headers)
    assert listed.status_code == 200, listed.text

    saved = await async_client.put(WIPAY, headers=headers, json=_body())
    assert saved.status_code == 200, saved.text
    assert saved.json()["has_credentials"] is True


@pytest.mark.usefixtures("wipay_env")
async def test_a_bookings_session_member_is_refused(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    member, org = await _org(db_async, MembershipRole.MEMBER)
    headers = _studio_headers(member.id, org.id)
    assert (await async_client.get(ACCOUNTS, headers=headers)).status_code == 403
    assert (
        await async_client.put(WIPAY, headers=headers, json=_body())
    ).status_code == 403


@pytest.mark.usefixtures("wipay_env")
async def test_an_account_session_admin_still_works(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    admin, org = await _org(db_async, MembershipRole.ADMIN)
    response = await async_client.get(ACCOUNTS, headers=headers_for(admin, org.id))
    assert response.status_code == 200, response.text


@pytest.mark.usefixtures("wipay_env")
async def test_omitting_the_account_number_keeps_the_stored_one(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    admin, org = await _org(db_async, MembershipRole.ADMIN)
    headers = _studio_headers(admin.id, org.id)
    first = await async_client.put(WIPAY, headers=headers, json=_body())
    assert first.status_code == 200, first.text
    omitted = _body()
    del omitted["account_number"]
    second = await async_client.put(WIPAY, headers=headers, json=omitted)
    assert second.status_code == 200, second.text
    assert (await _stored(db_async, org.id))["account_number"] == WIPAY_ACCOUNT_NUMBER


@pytest.mark.usefixtures("wipay_env")
async def test_a_blank_account_number_keeps_the_stored_one(
    db_async: AsyncSession,
    async_client: httpx.AsyncClient,
) -> None:
    admin, org = await _org(db_async, MembershipRole.ADMIN)
    headers = _studio_headers(admin.id, org.id)
    first = await async_client.put(WIPAY, headers=headers, json=_body())
    assert first.status_code == 200, first.text
    blank = await async_client.put(
        WIPAY, headers=headers, json=_body(account_number="", api_key="")
    )
    assert blank.status_code == 200, blank.text
    stored = await _stored(db_async, org.id)
    assert stored["account_number"] == WIPAY_ACCOUNT_NUMBER
    assert stored["api_key"] == WIPAY_API_KEY
