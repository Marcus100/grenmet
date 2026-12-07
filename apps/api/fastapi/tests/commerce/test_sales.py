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

from src.commerce.models import ProductUnit, Sale, SaleLine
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


def _sale_body(
    unit_id: str, sale_id: str | None = None, rate: int = 0
) -> dict[str, Any]:
    return {
        "id": sale_id or str(uuid.uuid4()),
        "lines": [
            {
                "product_unit_id": unit_id,
                "quantity": 3,
                "unit_price_minor": 1250,
                "vat_rate_bp": rate,
            },
            {
                "description": "Ice",
                "quantity": 1,
                "unit_price_minor": 500,
                "vat_rate_bp": rate,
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


async def test_a_changed_basket_under_a_reused_sale_id_is_409_and_keeps_the_original(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    # The till shows the original receipt (with a note) after an edited retry; that
    # relies on the server refusing the edit, whatever was changed.
    owner, org = await entitled_org(db_async, "Edited Retry Shop")
    unit_id = await _unit(async_client, owner, org)
    body = _sale_body(unit_id)
    first = await _sell(async_client, owner, org, body, key="edit-1")
    assert first.status_code == 201, first.text

    edited_lines = [{**body["lines"][0], "quantity": 1}, body["lines"][1]]
    edited = {**body, "lines": edited_lines}
    for key in ("edit-1", "edit-2"):
        refused = await _sell(async_client, owner, org, edited, key=key)
        assert refused.status_code == 409, refused.text
        if key == "edit-2":
            assert "id_reused" in refused.json()["detail"]

    fetched = await async_client.get(
        f"{SALES_URL}/{body['id']}", headers=org_headers(owner, org)
    )
    assert fetched.status_code == 200
    assert fetched.json() == first.json()
    count = await db_async.scalar(
        select(func.count()).select_from(Sale).where(Sale.organisation_id == org.id)
    )
    assert count == 1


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
    # Registered now: the rate the till sent before (0) is refused.
    stale = await _sell(async_client, owner, org, _sale_body(unit_id))
    assert stale.status_code == 400
    assert "VAT rate" in stale.json()["detail"]
    resp = await _sell(async_client, owner, org, _sale_body(unit_id, rate=1500))
    assert resp.status_code == 201, resp.text
    receipt = resp.json()
    assert [line["vat_rate_bp"] for line in receipt["lines"]] == [1500, 1500]
    # round(3750 x 0.15 / 1.15) = 489; round(500 x 0.15 / 1.15) = 65.
    assert [line["vat_minor"] for line in receipt["lines"]] == [489, 65]
    assert receipt["vat_minor"] == 554

    short = {**_sale_body(unit_id, rate=1500), "tendered_minor": 4249}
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


async def test_vat_rate_is_derived_from_settings_and_zero_rating(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Derived Vat")
    unit_id = await _unit(async_client, owner, org)
    # Not registered: any rate other than 0 is refused, even the standard one.
    refused = await _sell(async_client, owner, org, _sale_body(unit_id, rate=1500))
    assert refused.status_code == 400
    await async_client.put(
        SETTINGS_URL,
        headers=org_headers(owner, org),
        json={"vat_registered": True, "standard_rate_bp": 1000},
    )
    wrong = await _sell(async_client, owner, org, _sale_body(unit_id, rate=1500))
    assert wrong.status_code == 400
    product_id = await _product_of(db_async, unit_id)
    await async_client.patch(
        f"{PRODUCTS_URL}/{product_id}",
        headers=org_headers(owner, org),
        json={"zero_rated": True},
    )
    body = _sale_body(unit_id, rate=1000)
    body["lines"][0]["vat_rate_bp"] = 0  # the zero-rated product
    resp = await _sell(async_client, owner, org, body)
    assert resp.status_code == 201, resp.text
    lines = resp.json()["lines"]
    assert [(line["vat_rate_bp"], line["vat_minor"] > 0) for line in lines] == [
        (0, False),
        (1000, True),
    ]


async def _product_of(db: AsyncSession, unit_id: str) -> str:
    product_id = await db.scalar(
        select(ProductUnit.product_id).where(ProductUnit.id == uuid.UUID(unit_id))
    )
    return str(product_id)


async def test_an_overridden_price_keeps_the_catalogue_price_visible(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Override Shop")
    unit_id = await _unit(async_client, owner, org)
    product_id = await _product_of(db_async, unit_id)
    priced = await async_client.post(
        f"{PRODUCTS_URL}/{product_id}/prices",
        headers=org_headers(owner, org, **{"Idempotency-Key": "override-price"}),
        json={"amount_minor": 1400},
    )
    assert priced.status_code == 201, priced.text
    receipt = (await _sell(async_client, owner, org, _sale_body(unit_id))).json()
    unit_line, custom_line = receipt["lines"]
    assert unit_line["unit_price_minor"] == 1250
    assert unit_line["catalogue_price_minor"] == 1400
    assert custom_line["catalogue_price_minor"] is None


@pytest.mark.parametrize(
    ("price", "quantity", "tendered", "status"),
    [
        (1_000_000_000, 1, 1_000_000_000, 201),
        (1_000_000_001, 1, 1_000_000_000, 422),
        (500_000_001, 2, 1_000_000_000, 400),
        (1, 1, 1_000_000_001, 422),
    ],
)
async def test_a_sale_is_capped_at_ten_million_xcd(
    price: int,
    quantity: int,
    tendered: int,
    status: int,
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
) -> None:
    owner, org = await entitled_org(db_async, "Cap Shop")
    body = {
        "id": str(uuid.uuid4()),
        "lines": [
            {
                "description": "Big",
                "quantity": quantity,
                "unit_price_minor": price,
                "vat_rate_bp": 0,
            }
        ],
        "tendered_minor": tendered,
    }
    resp = await _sell(async_client, owner, org, body)
    assert resp.status_code == status, resp.text


async def test_a_void_records_who_voided_and_why(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Reason Shop")
    unit_id = await _unit(async_client, owner, org)
    sale = (await _sell(async_client, owner, org, _sale_body(unit_id))).json()
    assert sale["recorded_by"] == str(owner.id)
    assert sale["void_reason"] is None
    resp = await async_client.post(
        f"{SALES_URL}/{sale['id']}/voids",
        headers=org_headers(owner, org, **{"Idempotency-Key": "void-reason"}),
        json={"id": str(uuid.uuid4()), "reason": "Wrong item"},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["void_reason"] == "Wrong item"
    assert resp.json()["recorded_by"] == str(owner.id)


async def test_the_database_refuses_a_void_that_does_not_negate_a_sale(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Trigger Shop")
    unit_id = await _unit(async_client, owner, org)
    sale = (await _sell(async_client, owner, org, _sale_body(unit_id))).json()
    void_id = str(uuid.uuid4())
    assert (
        await _void(async_client, owner, org, sale["id"], void_id)
    ).status_code == 201
    insert = text(
        "INSERT INTO commerce.sale (id, organisation_id, receipt_number, kind,"
        " voids_sale_id, currency, total_minor, vat_minor, tendered_minor,"
        " change_minor, request_hash, sold_at, created_at) VALUES (:id, :org,"
        " :number, 'void', :original, 'XCD', :total, 0, 0, :change, 'x', now(),"
        " now())"
    )
    cases = [
        (sale["id"], -1, 99),  # not the exact negative of the sale
        (void_id, 0, 98),  # a void of a void
    ]
    for original, total, number in cases:
        with pytest.raises(DBAPIError, match="a void must"):
            async with db_async.begin_nested():
                await db_async.execute(
                    insert,
                    {
                        "id": uuid.uuid4(),
                        "org": org.id,
                        "number": number,
                        "original": original,
                        "total": total,
                        "change": -total,
                    },
                )
