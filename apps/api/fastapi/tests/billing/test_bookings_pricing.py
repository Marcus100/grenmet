"""Bookings price list and calculation (#2898, ADR-0065 amendment)."""

import httpx
import pytest

from src.billing import bookings_pricing

_URL = "/api/v1/billing/public/plans/bookings"


@pytest.mark.parametrize(
    ("logins", "premium", "total"),
    [
        (1, False, 2000),
        (2, False, 3000),
        (5, False, 6000),
        (1, True, 5000),
        (2, True, 6000),
        (5, True, 9000),
    ],
)
def test_quote_totals(logins: int, premium: bool, total: int) -> None:
    q = bookings_pricing.quote(staff_logins=logins, premium=premium)
    assert q.total_minor == total
    assert q.extra_logins == logins - 1
    assert q.total_minor == q.base_minor + q.extra_logins_minor + q.premium_minor


def test_no_logins_is_refused() -> None:
    with pytest.raises(ValueError, match="at least one"):
        bookings_pricing.quote(staff_logins=0, premium=False)


async def test_price_list_is_public(async_client: httpx.AsyncClient) -> None:
    resp = await async_client.get(_URL)
    assert resp.status_code == 200
    body = resp.json()
    assert body["currency"] == "XCD"
    assert body["base_monthly_minor"] == 2000
    assert body["extra_login_monthly_minor"] == 1000
    assert body["premium_monthly_minor"] == 3000
    assert body["premium_messages_included"] == 200
    assert body["quote"] is None


async def test_price_list_quotes_a_team(async_client: httpx.AsyncClient) -> None:
    resp = await async_client.get(_URL, params={"staff_logins": 5, "premium": True})
    assert resp.status_code == 200
    quote = resp.json()["quote"]
    assert quote["extra_logins"] == 4
    assert quote["total_minor"] == 9000


@pytest.mark.parametrize("logins", [0, 101])
async def test_quote_rejects_out_of_range_logins(
    async_client: httpx.AsyncClient, logins: int
) -> None:
    resp = await async_client.get(_URL, params={"staff_logins": logins})
    assert resp.status_code == 422
