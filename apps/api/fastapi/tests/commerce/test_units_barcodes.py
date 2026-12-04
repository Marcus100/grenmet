"""Product units and barcode lookup (ADR-0063 section 3, slice 1).

A unit is a way of counting a product (for example "case of 24 singles") with
its own barcode. Barcodes are unique per organisation: two organisations may
register the same barcode and each finds only its own. Creates take a client
ID as well as ``Idempotency-Key``: the same client ID with the same body returns
the first answer, and with a different body it is refused (``id_reused``).
"""

import uuid
from typing import Any

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.commerce import service
from tests.commerce.support import (
    PRODUCTS_URL,
    create_product,
    entitled_org,
    org_headers,
)

BARCODE_URL = "/api/v1/commerce/org/barcodes"


def _units_url(product_id: str) -> str:
    return f"{PRODUCTS_URL}/{product_id}/units"


async def _add_unit(
    client: httpx.AsyncClient,
    user: Any,
    org: Any,
    product_id: str,
    *,
    unit_id: str | None = None,
    name: str = "Single",
    units_per_unit: int = 1,
    barcode: str | None = "5000112637922",
    key: str | None = None,
) -> httpx.Response:
    body: dict[str, Any] = {
        "id": unit_id or str(uuid.uuid4()),
        "name": name,
        "units_per_unit": units_per_unit,
        "barcode": barcode,
    }
    return await client.post(
        _units_url(product_id),
        headers=org_headers(user, org, **{"Idempotency-Key": key or body["id"]}),
        json=body,
    )


async def test_owner_adds_units_and_lists_them(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Units Co")
    product = await create_product(async_client, owner, org, "Cola 330ml")
    single = await _add_unit(async_client, owner, org, product["id"])
    case = await _add_unit(
        async_client,
        owner,
        org,
        product["id"],
        name="Case of 24",
        units_per_unit=24,
        barcode="50001126379",
    )
    assert single.status_code == 201, single.text
    assert case.status_code == 201, case.text
    assert case.json()["units_per_unit"] == 24

    listed = await async_client.get(
        _units_url(product["id"]), headers=org_headers(owner, org)
    )
    assert listed.status_code == 200, listed.text
    assert listed.json()["count"] == 2


async def test_a_barcode_finds_its_product_and_unit(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Lookup Co")
    product = await create_product(async_client, owner, org, "Rum 750ml")
    await _add_unit(async_client, owner, org, product["id"], barcode="5000112600001")
    resp = await async_client.get(
        f"{BARCODE_URL}/5000112600001", headers=org_headers(owner, org)
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["product"]["id"] == product["id"]
    assert body["product"]["name"] == "Rum 750ml"
    assert body["unit"]["barcode"] == "5000112600001"
    assert body["unit"]["units_per_unit"] == 1


async def test_two_organisations_register_the_same_barcode_and_see_only_their_own(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    first, first_org = await entitled_org(db_async, "Barcode A")
    second, second_org = await entitled_org(db_async, "Barcode B")
    code = "4006381333931"
    a_product = await create_product(async_client, first, first_org, "A Biscuit")
    b_product = await create_product(async_client, second, second_org, "B Biscuit")
    a_unit = await _add_unit(
        async_client, first, first_org, a_product["id"], barcode=code
    )
    b_unit = await _add_unit(
        async_client, second, second_org, b_product["id"], barcode=code
    )
    assert a_unit.status_code == 201, a_unit.text
    assert b_unit.status_code == 201, b_unit.text

    a_found = await async_client.get(
        f"{BARCODE_URL}/{code}", headers=org_headers(first, first_org)
    )
    b_found = await async_client.get(
        f"{BARCODE_URL}/{code}", headers=org_headers(second, second_org)
    )
    assert a_found.json()["product"]["name"] == "A Biscuit"
    assert b_found.json()["product"]["name"] == "B Biscuit"


async def test_another_organisations_barcode_is_not_found(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Hidden Barcode Co")
    product = await create_product(async_client, owner, org, "Hidden")
    await _add_unit(async_client, owner, org, product["id"], barcode="9990001112223")
    other, other_org = await entitled_org(db_async, "Probing Co")
    resp = await async_client.get(
        f"{BARCODE_URL}/9990001112223", headers=org_headers(other, other_org)
    )
    assert resp.status_code == 404


async def test_an_unknown_barcode_is_not_found(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Unknown Barcode Co")
    resp = await async_client.get(
        f"{BARCODE_URL}/0000000000000", headers=org_headers(owner, org)
    )
    assert resp.status_code == 404


async def test_a_barcode_repeated_within_one_organisation_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Dup Barcode Co")
    first = await create_product(async_client, owner, org, "First")
    second = await create_product(async_client, owner, org, "Second")
    assert (
        await _add_unit(async_client, owner, org, first["id"], barcode="1234567890")
    ).status_code == 201
    resp = await _add_unit(async_client, owner, org, second["id"], barcode="1234567890")
    assert resp.status_code == 409, resp.text


async def test_same_client_id_and_body_returns_the_first_answer(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Replay Unit Co")
    product = await create_product(async_client, owner, org, "Replay")
    unit_id = str(uuid.uuid4())
    first = await _add_unit(
        async_client, owner, org, product["id"], unit_id=unit_id, key="k-1"
    )
    again = await _add_unit(
        async_client, owner, org, product["id"], unit_id=unit_id, key="k-2"
    )
    assert first.status_code == 201, first.text
    assert again.status_code == 200, again.text
    assert again.json()["id"] == unit_id
    listed = await async_client.get(
        _units_url(product["id"]), headers=org_headers(owner, org)
    )
    assert listed.json()["count"] == 1


async def test_same_client_id_with_a_different_body_is_id_reused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Reuse Unit Co")
    product = await create_product(async_client, owner, org, "Reuse")
    unit_id = str(uuid.uuid4())
    assert (
        await _add_unit(
            async_client, owner, org, product["id"], unit_id=unit_id, key="r-1"
        )
    ).status_code == 201
    resp = await _add_unit(
        async_client,
        owner,
        org,
        product["id"],
        unit_id=unit_id,
        name="Different",
        key="r-2",
    )
    assert resp.status_code == 409, resp.text
    assert "id_reused" in resp.text


async def test_a_client_id_owned_by_another_organisation_is_id_reused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Victim Unit Co")
    product = await create_product(async_client, owner, org, "Victim unit")
    unit_id = str(uuid.uuid4())
    assert (
        await _add_unit(async_client, owner, org, product["id"], unit_id=unit_id)
    ).status_code == 201
    other, other_org = await entitled_org(db_async, "Guessing Co")
    other_product = await create_product(async_client, other, other_org, "Mine")
    resp = await _add_unit(
        async_client, other, other_org, other_product["id"], unit_id=unit_id
    )
    assert resp.status_code == 409, resp.text
    assert "id_reused" in resp.text


async def test_units_must_be_positive_strict_integers(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Strict Unit Co")
    product = await create_product(async_client, owner, org, "Strict")
    zero = await _add_unit(async_client, owner, org, product["id"], units_per_unit=0)
    assert zero.status_code == 422
    text_count = await async_client.post(
        _units_url(product["id"]),
        headers=org_headers(owner, org, **{"Idempotency-Key": "strict-1"}),
        json={
            "id": str(uuid.uuid4()),
            "name": "Case",
            "units_per_unit": "24",
            "barcode": None,
        },
    )
    assert text_count.status_code == 422


async def test_a_malformed_barcode_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Bad Barcode Co")
    product = await create_product(async_client, owner, org, "Bad barcode")
    resp = await _add_unit(async_client, owner, org, product["id"], barcode="12 34")
    assert resp.status_code == 422


async def test_a_product_removed_before_the_insert_is_not_found(
    async_client: httpx.AsyncClient, db_async: AsyncSession, monkeypatch: Any
) -> None:
    """The product check passes, then the product is gone: a 404, never id_reused."""

    async def product_still_there(*_args: Any, **_kwargs: Any) -> None:
        return None

    monkeypatch.setattr(service, "get_product", product_still_there)
    owner, org = await entitled_org(db_async, "Vanished Product Co")
    missing_product = str(uuid.uuid4())
    resp = await _add_unit(async_client, owner, org, missing_product)
    assert resp.status_code == 404, resp.text
    assert "id_reused" not in resp.text


async def test_a_barcode_taken_between_check_and_insert_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession, monkeypatch: Any
) -> None:
    """The pre-check misses a concurrent insert; the database's barcode constraint decides."""
    owner, org = await entitled_org(db_async, "Barcode Race Co")
    product = await create_product(async_client, owner, org, "Race")
    code = "7777000011112"
    assert (
        await _add_unit(async_client, owner, org, product["id"], barcode=code)
    ).status_code == 201

    async def pre_check_misses(*_args: Any, **_kwargs: Any) -> bool:
        return False

    monkeypatch.setattr(service, "_barcode_taken", pre_check_misses)
    resp = await _add_unit(async_client, owner, org, product["id"], barcode=code)
    assert resp.status_code == 409, resp.text
    assert "already has a unit with that barcode" in resp.text
