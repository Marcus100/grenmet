"""The deposit route on the Studio booking detail and the payment kind on the
customer's payment summary (#2149). The web words the deposit by them: staff "Mark
deposit received" for a payment-link deposit, customers "Pay your deposit" or "Pay
now"."""

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings.models import BookingProfile
from tests.bookings.test_deposit_wipay import LINK, _detail, _enable_wipay
from tests.bookings.test_deposits import DEPOSIT, _book_deposit, _deposit_studio
from tests.payments import wipay_support

org_secret_keys = wipay_support.org_secret_keys
wipay_env = wipay_support.wipay_env


async def test_a_payment_link_deposit_reads_payment_link_and_deposit(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    booking = receipt["booking"]

    assert booking["payment"]["amount_minor"] == DEPOSIT
    assert booking["payment"]["payment_kind"] == "deposit"
    detail = await _detail(async_client, studio, booking["id"])
    assert detail["deposit_route"] == "payment_link"
    # The Stripe-only flag stays false: a payment-link deposit has no checkout.
    assert detail["deposit_payment_link"] is False


async def test_a_booking_with_no_online_route_reads_none(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=None)
    receipt = await _book_deposit(async_client, studio, db=db_async, verify=False)
    assert receipt["booking"]["payment"] is None
    detail = await _detail(async_client, studio, receipt["booking"]["id"])
    assert detail["deposit_route"] == "none"


@pytest.mark.usefixtures("wipay_env")
async def test_a_wipay_deposit_reads_wipay(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    await _enable_wipay(async_client, studio)
    receipt = await _book_deposit(async_client, studio, db=db_async)
    assert receipt["booking"]["payment"]["payment_kind"] == "deposit"
    detail = await _detail(async_client, studio, receipt["booking"]["id"])
    assert detail["deposit_route"] == "wipay"
    # The Studio shows "Record WiPay refund" only for a WiPay payment (#1671 item 9).
    assert detail["deposit_provider"] == "wipay"


@pytest.mark.usefixtures("wipay_env")
async def test_the_route_follows_the_booking_currency_not_the_profile(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    # A EUR booking never routes to WiPay, even after the profile moves to XCD.
    studio = await _deposit_studio(db_async, async_client, deposit_payment_link=LINK)
    await _enable_wipay(async_client, studio)
    profile = await db_async.scalar(
        select(BookingProfile).where(BookingProfile.organisation_id == studio.org_id)
    )
    assert profile is not None
    profile.currency = "EUR"
    await db_async.commit()
    receipt = await _book_deposit(async_client, studio, db=db_async)
    assert receipt["booking"]["currency"] == "EUR"
    profile.currency = "XCD"
    await db_async.commit()

    detail = await _detail(async_client, studio, receipt["booking"]["id"])
    assert detail["deposit_route"] == "payment_link"
