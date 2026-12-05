"""Sales, receipts, voids and the day's total (ADR-0063 section 4, #2667).

The acceptance rules: one sale per client ID, the total is the sum of the lines,
another organisation's sale is 404, and a void reverses the sale. ``sale`` and
``sale_line`` are append-only (trigger), except for the organisation cascade.
"""

import uuid
from datetime import timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from src.commerce.models import Sale, SaleLine
from src.organisations.models import PlatformOrganisation
from src.utils.timezones import local_today
from tests.commerce.support import (
    PRODUCTS_URL,
    create_product,
    entitled_org,
    install_test_role_bundles,
    keyed_member,
    org_headers,
)

SALES_URL = "/api/v1/commerce/org/sales"
SETTINGS_URL = "/api/v1/commerce/org/settings"


async def _unit(
    client: httpx.AsyncClient, owner: Any, org: Any, name: str = "Rice 2kg"
) -> str:
    product = await create_product(client, owner, org, name)
    resp = await client.post(
        f"{PRODUCTS_URL}/{product['id']}/units",
        headers=org_headers(owner, org, **{"Idempotency-Key": f"unit-{name}"}),
        json={"id": str(uuid.uuid4()), "name": "Bag", "units_per_unit": 1},
    )
    assert resp.status_code == 201, resp.text
    unit_id: str = resp.json()["id"]
    return unit_id


def _sale_body(unit_id: str, sale_id: str | None = None) -> dict[str, Any]:
    return {
        "id": sale_id or str(uuid.uuid4()),
        "lines": [
            {
                "product_unit_id": unit_id,
                "quantity": 3,
                "unit_price_minor": 1250,
                "vat_rate_bp": 1500,
            },
            {
                "description": "Ice",
                "quantity": 1,
                "unit_price_minor": 500,
                "vat_rate_bp": 1500,
            },
        ],
        "tendered_minor": 5000,
    }


async def _sell(
    client: httpx.AsyncClient,
    owner: Any,
    org: Any,
    body: dict[str, Any],
    key: str | None = None,
) -> httpx.Response:
    return await client.post(
        SALES_URL,
        headers=org_headers(
            owner, org, **{"Idempotency-Key": key or f"sale-{uuid.uuid4()}"}
        ),
        json=body,
    )


async def _void(
    client: httpx.AsyncClient, owner: Any, org: Any, sale_id: str, void_id: str
) -> httpx.Response:
    return await client.post(
        f"{SALES_URL}/{sale_id}/voids",
        headers=org_headers(owner, org, **{"Idempotency-Key": f"void-{uuid.uuid4()}"}),
        json={"id": void_id},
    )


async def test_a_sale_returns_a_numbered_receipt_whose_total_is_the_sum_of_lines(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Corner Shop")
    unit_id = await _unit(async_client, owner, org)
    resp = await _sell(async_client, owner, org, _sale_body(unit_id))
    assert resp.status_code == 201, resp.text
    receipt = resp.json()
    assert receipt["receipt_number"] == 1
    assert receipt["kind"] == "sale"
    assert [line["line_total_minor"] for line in receipt["lines"]] == [3750, 500]
    assert receipt["total_minor"] == sum(
        line["line_total_minor"] for line in receipt["lines"]
    )
    assert receipt["total_minor"] == 4250
    assert receipt["change_minor"] == 750
    assert receipt["lines"][0]["description"] == "Rice 2kg (Bag)"
    # Not VAT registered (the default): no VAT on the receipt.
    assert receipt["vat_minor"] == 0
    assert receipt["sold_at"].endswith("Z")

    second = await _sell(async_client, owner, org, _sale_body(unit_id))
    assert second.json()["receipt_number"] == 2
    fetched = await async_client.get(
        f"{SALES_URL}/{receipt['id']}", headers=org_headers(owner, org)
    )
    assert fetched.status_code == 200
    assert fetched.json() == receipt


async def test_the_same_client_id_twice_gives_one_sale(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Retry Shop")
    unit_id = await _unit(async_client, owner, org)
    body = _sale_body(unit_id)
    first = await _sell(async_client, owner, org, body, key="till-1")
    # A new Idempotency-Key (a till that lost its first answer) with the same ID.
    again = await _sell(async_client, owner, org, body, key="till-2")
    assert first.status_code == 201, first.text
    assert again.status_code == 200, again.text
    assert again.json() == first.json()
    count = await db_async.scalar(
        select(func.count()).select_from(Sale).where(Sale.organisation_id == org.id)
    )
    assert count == 1

    changed = {**body, "tendered_minor": 9000}
    reused = await _sell(async_client, owner, org, changed, key="till-3")
    assert reused.status_code == 409
    assert "id_reused" in reused.json()["detail"]


async def test_a_client_id_of_another_organisation_is_id_reused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    victim, victim_org = await entitled_org(db_async, "Id Victim")
    unit_id = await _unit(async_client, victim, victim_org)
    body = _sale_body(unit_id)
    assert (await _sell(async_client, victim, victim_org, body)).status_code == 201
    other, other_org = await entitled_org(db_async, "Id Other")
    custom = {
        "id": body["id"],
        "lines": [
            {"description": "X", "quantity": 1, "unit_price_minor": 1, "vat_rate_bp": 0}
        ],
        "tendered_minor": 1,
    }
    resp = await _sell(async_client, other, other_org, custom)
    assert resp.status_code == 409
    assert "id_reused" in resp.json()["detail"]


async def test_another_organisations_sale_and_unit_answer_404(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    victim, victim_org = await entitled_org(db_async, "Sale Victim")
    unit_id = await _unit(async_client, victim, victim_org)
    sale = (await _sell(async_client, victim, victim_org, _sale_body(unit_id))).json()
    attacker, attacker_org = await entitled_org(db_async, "Sale Attacker")
    read = await async_client.get(
        f"{SALES_URL}/{sale['id']}", headers=org_headers(attacker, attacker_org)
    )
    assert read.status_code == 404
    void = await _void(
        async_client, attacker, attacker_org, sale["id"], str(uuid.uuid4())
    )
    assert void.status_code == 404
    with_victim_unit = await _sell(
        async_client, attacker, attacker_org, _sale_body(unit_id)
    )
    assert with_victim_unit.status_code == 404
    day = await async_client.get(SALES_URL, headers=org_headers(attacker, attacker_org))
    assert day.json()["data"] == []
    assert day.json()["total_minor"] == 0


async def test_a_void_reverses_the_sale(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Void Shop")
    unit_id = await _unit(async_client, owner, org)
    sale = (await _sell(async_client, owner, org, _sale_body(unit_id))).json()
    void_id = str(uuid.uuid4())
    resp = await _void(async_client, owner, org, sale["id"], void_id)
    assert resp.status_code == 201, resp.text
    void = resp.json()
    assert void["kind"] == "void"
    assert void["voids_sale_id"] == sale["id"]
    assert void["receipt_number"] == 2
    assert void["total_minor"] == -sale["total_minor"]
    assert void["vat_minor"] == -sale["vat_minor"]
    assert void["change_minor"] == sale["total_minor"]
    assert [line["quantity"] for line in void["lines"]] == [
        -line["quantity"] for line in sale["lines"]
    ]
    assert [line["line_total_minor"] for line in void["lines"]] == [
        -line["line_total_minor"] for line in sale["lines"]
    ]

    original = await async_client.get(
        f"{SALES_URL}/{sale['id']}", headers=org_headers(owner, org)
    )
    assert original.json()["voided_by_sale_id"] == void_id
    assert original.json()["total_minor"] == sale["total_minor"]

    day = (await async_client.get(SALES_URL, headers=org_headers(owner, org))).json()
    assert day["total_minor"] == 0
    assert (day["sale_count"], day["void_count"], day["count"]) == (1, 1, 2)

    # Replay of the same void is the stored void; a second void is refused.
    replay = await _void(async_client, owner, org, sale["id"], void_id)
    assert replay.status_code == 200
    assert replay.json() == void
    second = await _void(async_client, owner, org, sale["id"], str(uuid.uuid4()))
    assert second.status_code == 409
    of_void = await _void(async_client, owner, org, void_id, str(uuid.uuid4()))
    assert of_void.status_code == 409


async def test_todays_total_is_the_sum_of_the_days_sales(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Total Shop")
    unit_id = await _unit(async_client, owner, org)
    totals = []
    for _ in range(3):
        resp = await _sell(async_client, owner, org, _sale_body(unit_id))
        totals.append(resp.json()["total_minor"])
    day = await async_client.get(
        SALES_URL, headers=org_headers(owner, org), params={"size": 2}
    )
    assert day.status_code == 200, day.text
    body = day.json()
    assert body["date"] == local_today().isoformat()
    assert body["total_minor"] == sum(totals)
    assert body["sale_count"] == 3
    assert len(body["data"]) == 2
    assert [r["receipt_number"] for r in body["data"]] == [3, 2]
    yesterday = (local_today() - timedelta(days=1)).isoformat()
    empty = await async_client.get(
        SALES_URL, headers=org_headers(owner, org), params={"date": yesterday}
    )
    assert empty.json()["total_minor"] == 0
    assert empty.json()["data"] == []
    far = await async_client.get(
        SALES_URL, headers=org_headers(owner, org), params={"date": "1999-12-31"}
    )
    assert far.status_code == 400


async def test_vat_shows_only_when_registered_and_tender_must_cover_the_total(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Vat Shop")
    unit_id = await _unit(async_client, owner, org)
    saved = await async_client.put(
        SETTINGS_URL, headers=org_headers(owner, org), json={"vat_registered": True}
    )
    assert saved.status_code == 200
    receipt = (await _sell(async_client, owner, org, _sale_body(unit_id))).json()
    # round(3750 x 0.15 / 1.15) = 489; round(500 x 0.15 / 1.15) = 65.
    assert [line["vat_minor"] for line in receipt["lines"]] == [489, 65]
    assert receipt["vat_minor"] == 554

    short = {**_sale_body(unit_id), "tendered_minor": 4249}
    resp = await _sell(async_client, owner, org, short)
    assert resp.status_code == 400


@pytest.mark.parametrize(
    "line",
    [
        {"quantity": 1, "unit_price_minor": 1, "vat_rate_bp": 0},
        {
            "description": "Both",
            "product_unit_id": str(uuid.uuid4()),
            "quantity": 1,
            "unit_price_minor": 1,
            "vat_rate_bp": 0,
        },
        {"description": "Zero", "quantity": 0, "unit_price_minor": 1, "vat_rate_bp": 0},
        {
            "description": "Float",
            "quantity": 1,
            "unit_price_minor": 1.5,
            "vat_rate_bp": 0,
        },
        {"description": "Neg", "quantity": 1, "unit_price_minor": -1, "vat_rate_bp": 0},
    ],
)
async def test_malformed_lines_are_refused(
    line: dict[str, Any], async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Bad Lines")
    body = {"id": str(uuid.uuid4()), "lines": [line], "tendered_minor": 10}
    resp = await _sell(async_client, owner, org, body)
    assert resp.status_code == 422, resp.text


async def test_voiding_needs_its_own_key(
    async_client: httpx.AsyncClient, db_async: AsyncSession, monkeypatch: Any
) -> None:
    owner, org = await entitled_org(db_async, "Key Shop")
    registry = install_test_role_bundles(monkeypatch)
    seller = await keyed_member(db_async, org, registry, frozenset({"commerce.sell"}))
    unit_id = await _unit(async_client, owner, org)
    sale = await _sell(async_client, seller, org, _sale_body(unit_id))
    assert sale.status_code == 201, sale.text
    refused = await _void(
        async_client, seller, org, sale.json()["id"], str(uuid.uuid4())
    )
    assert refused.status_code == 403
    voider = await keyed_member(
        db_async, org, registry, frozenset({"commerce.sales.void"})
    )
    allowed = await _void(
        async_client, voider, org, sale.json()["id"], str(uuid.uuid4())
    )
    assert allowed.status_code == 201, allowed.text
    no_sell = await _sell(async_client, voider, org, _sale_body(unit_id))
    assert no_sell.status_code == 403


async def test_sales_and_lines_are_append_only_but_erasure_cascades(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Append Shop")
    unit_id = await _unit(async_client, owner, org)
    sale = (await _sell(async_client, owner, org, _sale_body(unit_id))).json()
    for statement in (
        "UPDATE commerce.sale SET total_minor = 0 WHERE id = :id",
        "DELETE FROM commerce.sale WHERE id = :id",
        "UPDATE commerce.sale_line SET quantity = 1 WHERE sale_id = :id",
        "DELETE FROM commerce.sale_line WHERE sale_id = :id",
    ):
        with pytest.raises(DBAPIError, match="append-only"):
            async with db_async.begin_nested():
                await db_async.execute(text(statement), {"id": sale["id"]})

    await db_async.execute(
        delete(PlatformOrganisation).where(PlatformOrganisation.id == org.id)
    )
    await db_async.commit()
    left = await db_async.scalar(
        select(func.count())
        .select_from(SaleLine)
        .where(SaleLine.organisation_id == org.id)
    )
    assert left == 0
