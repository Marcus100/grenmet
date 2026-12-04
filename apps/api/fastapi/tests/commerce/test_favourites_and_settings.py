"""Favourites, the zero-rated flag and organisation VAT settings (ADR-0063 slice 1).

VAT is off by default (``vat_registered`` false), so the Inland Revenue threshold
does not block the build. The standard rate is 1500 basis points (15%) and is a
setting. Favourites are ordered by position; a product is a favourite only while
it has a position.
"""

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from tests.commerce.support import (
    PRODUCTS_URL,
    create_product,
    entitled_org,
    org_headers,
)

SETTINGS_URL = "/api/v1/commerce/org/settings"
FAVOURITES_URL = "/api/v1/commerce/org/favourites"


async def test_vat_settings_default_to_off_at_fifteen_percent(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Default VAT Co")
    resp = await async_client.get(SETTINGS_URL, headers=org_headers(owner, org))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["vat_registered"] is False
    assert body["standard_rate_bp"] == 1500
    assert body["vat_registration_number"] is None


async def test_owner_registers_for_vat_and_the_setting_is_kept(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Register VAT Co")
    headers = org_headers(owner, org)
    resp = await async_client.put(
        SETTINGS_URL,
        headers=headers,
        json={
            "vat_registered": True,
            "standard_rate_bp": 1500,
            "vat_registration_number": "VAT-0001",
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["vat_registered"] is True
    again = await async_client.get(SETTINGS_URL, headers=headers)
    assert again.json()["vat_registration_number"] == "VAT-0001"


async def test_settings_are_per_organisation(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    first, first_org = await entitled_org(db_async, "Settings A")
    second, second_org = await entitled_org(db_async, "Settings B")
    await async_client.put(
        SETTINGS_URL,
        headers=org_headers(first, first_org),
        json={"vat_registered": True, "standard_rate_bp": 1000},
    )
    resp = await async_client.get(SETTINGS_URL, headers=org_headers(second, second_org))
    assert resp.json()["vat_registered"] is False
    assert resp.json()["standard_rate_bp"] == 1500


async def test_the_rate_must_be_a_whole_number_of_basis_points_in_range(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Rate Range Co")
    headers = org_headers(owner, org)
    too_high = await async_client.put(
        SETTINGS_URL,
        headers=headers,
        json={"vat_registered": True, "standard_rate_bp": 10001},
    )
    as_text = await async_client.put(
        SETTINGS_URL,
        headers=headers,
        json={"vat_registered": True, "standard_rate_bp": "15"},
    )
    assert too_high.status_code == 422
    assert as_text.status_code == 422


async def test_zero_rated_flag_is_set_on_a_product(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Zero Rated Co")
    product = await create_product(async_client, owner, org, "Bread")
    assert product["zero_rated"] is False
    resp = await async_client.patch(
        f"{PRODUCTS_URL}/{product['id']}",
        headers=org_headers(owner, org),
        json={"zero_rated": True},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["zero_rated"] is True


async def test_a_product_becomes_a_favourite_at_a_position(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Favourite Co")
    headers = org_headers(owner, org)
    product = await create_product(async_client, owner, org, "Sugar 1kg")
    resp = await async_client.put(
        f"{PRODUCTS_URL}/{product['id']}/favourite",
        headers=headers,
        json={"position": 2},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["favourite_position"] == 2


async def test_favourites_list_in_position_order(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Order Co")
    headers = org_headers(owner, org)
    names_and_positions = [("Third", 3), ("First", 1), ("Second", 2)]
    for name, position in names_and_positions:
        product = await create_product(async_client, owner, org, name)
        await async_client.put(
            f"{PRODUCTS_URL}/{product['id']}/favourite",
            headers=headers,
            json={"position": position},
        )
    await create_product(async_client, owner, org, "Not a favourite")
    resp = await async_client.get(FAVOURITES_URL, headers=headers)
    assert resp.status_code == 200, resp.text
    assert [row["name"] for row in resp.json()["data"]] == [
        "First",
        "Second",
        "Third",
    ]


async def test_removing_a_favourite_takes_it_off_the_list(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Unfav Co")
    headers = org_headers(owner, org)
    product = await create_product(async_client, owner, org, "Tea")
    await async_client.put(
        f"{PRODUCTS_URL}/{product['id']}/favourite",
        headers=headers,
        json={"position": 1},
    )
    resp = await async_client.delete(
        f"{PRODUCTS_URL}/{product['id']}/favourite", headers=headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["favourite_position"] is None
    listed = await async_client.get(FAVOURITES_URL, headers=headers)
    assert listed.json()["count"] == 0


async def test_another_organisations_favourite_is_not_listed(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    other, other_org = await entitled_org(db_async, "Other Fav Co")
    other_product = await create_product(async_client, other, other_org, "Theirs")
    await async_client.put(
        f"{PRODUCTS_URL}/{other_product['id']}/favourite",
        headers=org_headers(other, other_org),
        json={"position": 1},
    )
    owner, org = await entitled_org(db_async, "Fav Viewer Co")
    listed = await async_client.get(FAVOURITES_URL, headers=org_headers(owner, org))
    assert listed.json()["count"] == 0


async def test_a_favourite_position_must_be_positive(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Position Co")
    product = await create_product(async_client, owner, org, "Position")
    resp = await async_client.put(
        f"{PRODUCTS_URL}/{product['id']}/favourite",
        headers=org_headers(owner, org),
        json={"position": 0},
    )
    assert resp.status_code == 422


async def test_an_omitted_rate_and_number_reset_to_the_defaults(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    """PUT replaces the whole record: omitted fields take their defaults."""
    owner, org = await entitled_org(db_async, "Replace Settings Co")
    headers = org_headers(owner, org)
    await async_client.put(
        SETTINGS_URL,
        headers=headers,
        json={
            "vat_registered": True,
            "standard_rate_bp": 1000,
            "vat_registration_number": "VAT-9",
        },
    )
    resp = await async_client.put(
        SETTINGS_URL, headers=headers, json={"vat_registered": True}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["standard_rate_bp"] == 1500
    assert resp.json()["vat_registration_number"] is None
