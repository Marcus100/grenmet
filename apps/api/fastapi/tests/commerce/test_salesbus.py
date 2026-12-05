"""Salesbus routes, runs, visits and the end-of-day summary (ADR-0063, #2669)."""

import random
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.commerce.constants import CATALOGUE_MANAGE_KEY
from src.commerce.salesbus.constants import VANS_MANAGE_KEY
from src.commerce.salesbus.models import SalesbusVisit, SalesbusVisitLine
from tests.commerce.salesbus_support import (
    ROUTES_URL,
    RUNS_URL,
    create_route,
    route_and_run,
    start_run,
    visit_body,
)
from tests.commerce.support import (
    PRODUCTS_URL,
    create_product,
    entitled_org,
    install_test_role_bundles,
    keyed_member,
    org_headers,
)


async def _post_visit(
    client: httpx.AsyncClient, user: Any, org: Any, run_id: str, body: dict[str, Any]
) -> httpx.Response:
    return await client.post(
        f"{RUNS_URL}/{run_id}/visits", headers=org_headers(user, org), json=body
    )


async def test_create_and_list_routes_keeps_stop_order(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Route Co")
    route = await create_route(async_client, owner, org)
    assert [(s["position"], s["label"]) for s in route["stops"]] == [
        (1, "Corner Shop"),
        (2, "Bay Mart"),
        (3, "Hill Shop"),
    ]
    listed = await async_client.get(ROUTES_URL, headers=org_headers(owner, org))
    assert listed.json()["count"] == 1
    assert listed.json()["data"][0]["stops"] == route["stops"]


async def test_route_names_are_unique_per_organisation(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Dup Route Co")
    await create_route(async_client, owner, org, name="East")
    resp = await async_client.post(
        ROUTES_URL,
        headers=org_headers(owner, org, **{"Idempotency-Key": "second-east"}),
        json={"name": "East", "stops": [{"label": "A"}]},
    )
    assert resp.status_code == 409


async def test_starting_todays_run_twice_returns_the_same_run(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Run Co")
    route, run = await route_and_run(async_client, owner, org)
    again = await start_run(async_client, owner, org, route["id"])
    assert again.status_code == 200
    assert again.json()["id"] == run["id"]
    assert run["driver_user_id"] == str(owner.id)
    assert [s["id"] for s in run["stops"]] == [s["id"] for s in route["stops"]]


async def test_recording_the_same_visit_twice_gives_one_record(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Idempotent Van")
    route, run = await route_and_run(async_client, owner, org)
    product = await create_product(async_client, owner, org, "Water 500ml")
    body = visit_body(
        route["stops"][0]["id"],
        [{"product_id": product["id"], "quantity": 3, "unit_price_minor": 250}],
        cash_collected_minor=750,
        note="Left at the back door",
    )
    first = await _post_visit(async_client, owner, org, run["id"], body)
    second = await _post_visit(async_client, owner, org, run["id"], body)
    assert first.status_code == 201, first.text
    assert second.status_code == 200, second.text
    assert second.json() == first.json()
    visits = await db_async.scalar(
        select(func.count()).where(SalesbusVisit.id == uuid.UUID(body["id"]))
    )
    lines = await db_async.scalar(
        select(func.count()).where(SalesbusVisitLine.visit_id == uuid.UUID(body["id"]))
    )
    assert (visits, lines) == (1, 1)


async def test_same_visit_id_with_a_different_body_is_id_reused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Changed Body Van")
    route, run = await route_and_run(async_client, owner, org)
    body = visit_body(route["stops"][0]["id"], [], cash_collected_minor=100)
    assert (
        await _post_visit(async_client, owner, org, run["id"], body)
    ).status_code == 201
    changed = body | {"cash_collected_minor": 999}
    resp = await _post_visit(async_client, owner, org, run["id"], changed)
    assert resp.status_code == 409
    assert "id_reused" in resp.text


async def test_a_stop_has_one_visit_per_run(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "One Visit Van")
    route, run = await route_and_run(async_client, owner, org)
    stop = route["stops"][0]["id"]
    assert (
        await _post_visit(async_client, owner, org, run["id"], visit_body(stop, []))
    ).status_code == 201
    resp = await _post_visit(async_client, owner, org, run["id"], visit_body(stop, []))
    assert resp.status_code == 409


async def test_a_skipped_stop_needs_a_reason_and_no_lines(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Skip Van")
    route, run = await route_and_run(async_client, owner, org)
    stop = route["stops"][0]["id"]
    no_reason = visit_body(stop, []) | {"outcome": "skipped"}
    resp = await _post_visit(async_client, owner, org, run["id"], no_reason)
    assert resp.status_code == 422
    skipped = no_reason | {"skip_reason": "Shop closed"}
    resp = await _post_visit(async_client, owner, org, run["id"], skipped)
    assert resp.status_code == 201, resp.text
    assert resp.json()["skip_reason"] == "Shop closed"


async def test_arrival_far_from_the_run_date_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Late Van")
    route, run = await route_and_run(async_client, owner, org)
    body = visit_body(route["stops"][0]["id"], []) | {
        "arrived_at": (datetime.now(UTC) - timedelta(days=3)).isoformat()
    }
    resp = await _post_visit(async_client, owner, org, run["id"], body)
    assert resp.status_code == 422


async def test_a_stop_of_another_route_is_404(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Two Routes Van")
    _, run = await route_and_run(async_client, owner, org)
    other = await create_route(async_client, owner, org, name="Other")
    body = visit_body(other["stops"][0]["id"], [])
    resp = await _post_visit(async_client, owner, org, run["id"], body)
    assert resp.status_code == 404


async def test_summary_equals_the_sum_of_the_visits(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Summary Van")
    route, run = await route_and_run(async_client, owner, org)
    juice = await create_product(async_client, owner, org, "Juice")
    bread = await create_product(async_client, owner, org, "Bread")
    case = await async_client.post(
        f"{PRODUCTS_URL}/{juice['id']}/units",
        headers=org_headers(owner, org, **{"Idempotency-Key": "juice-case"}),
        json={"id": str(uuid.uuid4()), "name": "Case of 12", "units_per_unit": 12},
    )
    assert case.status_code == 201, case.text
    stops = [s["id"] for s in route["stops"]]
    bodies = [
        visit_body(
            stops[0],
            [
                {
                    "product_id": juice["id"],
                    "unit_id": case.json()["id"],
                    "quantity": 2,
                    "unit_price_minor": 3600,
                },
                {"product_id": bread["id"], "quantity": 5, "unit_price_minor": 450},
            ],
            cash_collected_minor=5000,
        ),
        visit_body(
            stops[1],
            [{"product_id": juice["id"], "quantity": 7, "unit_price_minor": 325}],
            cash_collected_minor=2275,
        ),
        visit_body(stops[2], []) | {"outcome": "skipped", "skip_reason": "Closed"},
    ]
    for body in bodies:
        resp = await _post_visit(async_client, owner, org, run["id"], body)
        assert resp.status_code == 201, resp.text
    # A replay must not count twice.
    await _post_visit(async_client, owner, org, run["id"], bodies[0])

    summary = (
        await async_client.get(
            f"{RUNS_URL}/{run['id']}/summary", headers=org_headers(owner, org)
        )
    ).json()
    visits = (
        await async_client.get(
            f"{RUNS_URL}/{run['id']}/visits", headers=org_headers(owner, org)
        )
    ).json()
    lines = [line for visit in visits for line in visit["lines"]]
    assert summary["sales_total_minor"] == sum(
        line["line_total_minor"] for line in lines
    )
    assert summary["sales_total_minor"] == 2 * 3600 + 5 * 450 + 7 * 325
    assert summary["cash_collected_minor"] == sum(
        v["cash_collected_minor"] or 0 for v in visits
    )
    assert (
        summary["stops_total"],
        summary["visited_count"],
        summary["skipped_count"],
    ) == (3, 2, 1)
    by_product = {p["product_name"]: p for p in summary["products"]}
    assert by_product["Juice"]["base_quantity"] == 2 * 12 + 7
    assert by_product["Juice"]["amount_minor"] == 2 * 3600 + 7 * 325
    assert by_product["Bread"]["base_quantity"] == 5
    assert (
        sum(p["amount_minor"] for p in summary["products"])
        == summary["sales_total_minor"]
    )


def _random_stops(seed: int) -> list[list[tuple[int, int, int]]]:
    """Up to three stops of up to four lines: (product index, quantity, price)."""
    rng = random.Random(seed)
    return [
        [
            (rng.randint(0, 1), rng.randint(1, 1000), rng.randint(0, 100_000))
            for _ in range(rng.randint(0, 4))
        ]
        for _ in range(rng.randint(1, 3))
    ]


@pytest.mark.parametrize("seed", range(5))
async def test_summary_total_is_the_sum_of_any_visits(
    seed: int,
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
) -> None:
    per_stop = _random_stops(seed)
    owner, org = await entitled_org(db_async, f"Random Van {seed}")
    route = await create_route(
        async_client,
        owner,
        org,
        stops=[{"label": f"Stop {i}"} for i in range(len(per_stop))],
    )
    run = (await start_run(async_client, owner, org, route["id"])).json()
    products = [
        await create_product(async_client, owner, org, name) for name in ("A", "B")
    ]
    expected = 0
    for stop, lines in zip(route["stops"], per_stop, strict=False):
        payload = [
            {
                "product_id": products[index]["id"],
                "quantity": quantity,
                "unit_price_minor": price,
            }
            for index, quantity, price in lines
        ]
        expected += sum(quantity * price for _, quantity, price in lines)
        resp = await _post_visit(
            async_client, owner, org, run["id"], visit_body(stop["id"], payload)
        )
        assert resp.status_code == 201, resp.text
    summary = (
        await async_client.get(
            f"{RUNS_URL}/{run['id']}/summary", headers=org_headers(owner, org)
        )
    ).json()
    assert summary["sales_total_minor"] == expected


async def test_salesbus_needs_the_vans_key(
    async_client: httpx.AsyncClient, db_async: AsyncSession, monkeypatch: Any
) -> None:
    registry = install_test_role_bundles(monkeypatch)
    owner, org = await entitled_org(db_async, "Keyed Van Co")
    route, run = await route_and_run(async_client, owner, org)
    catalogue_only = await keyed_member(
        db_async, org, registry, frozenset({CATALOGUE_MANAGE_KEY})
    )
    driver = await keyed_member(db_async, org, registry, frozenset({VANS_MANAGE_KEY}))
    refused = await async_client.get(
        f"{RUNS_URL}/{run['id']}", headers=org_headers(catalogue_only, org)
    )
    assert refused.status_code == 403
    allowed = await async_client.get(
        f"{RUNS_URL}/{run['id']}", headers=org_headers(driver, org)
    )
    assert allowed.status_code == 200
    resp = await _post_visit(
        async_client, driver, org, run["id"], visit_body(route["stops"][0]["id"], [])
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["recorded_by"] == str(driver.id)


async def _big_case(
    client: httpx.AsyncClient, owner: Any, org: Any
) -> tuple[dict[str, Any], str]:
    product = await create_product(client, owner, org, "Sugar grain")
    unit = await client.post(
        f"{PRODUCTS_URL}/{product['id']}/units",
        headers=org_headers(owner, org, **{"Idempotency-Key": "big-unit"}),
        json={
            "id": str(uuid.uuid4()),
            "name": "Million pack",
            "units_per_unit": 1_000_000,
        },
    )
    assert unit.status_code == 201, unit.text
    return product, unit.json()["id"]


async def test_a_line_over_the_base_unit_bound_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Huge Line Van")
    route, run = await route_and_run(async_client, owner, org)
    product, unit_id = await _big_case(async_client, owner, org)
    line = {
        "product_id": product["id"],
        "unit_id": unit_id,
        "quantity": 1001,
        "unit_price_minor": 1,
    }
    resp = await _post_visit(
        async_client, owner, org, run["id"], visit_body(route["stops"][0]["id"], [line])
    )
    assert resp.status_code == 422, resp.text
    assert "base units" in resp.text


async def test_summary_near_the_bound_does_not_overflow(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner, org = await entitled_org(db_async, "Near Bound Van")
    route, run = await route_and_run(async_client, owner, org)
    product, unit_id = await _big_case(async_client, owner, org)
    line = {
        "product_id": product["id"],
        "unit_id": unit_id,
        "quantity": 1000,
        "unit_price_minor": 10_000_000_000,
    }
    for stop in route["stops"][:2]:
        resp = await _post_visit(
            async_client, owner, org, run["id"], visit_body(stop["id"], [line])
        )
        assert resp.status_code == 201, resp.text
    resp = await async_client.get(
        f"{RUNS_URL}/{run['id']}/summary", headers=org_headers(owner, org)
    )
    assert resp.status_code == 200, resp.text
    summary = resp.json()
    # Two lines of 10^9 base units each: past the 32-bit INTEGER range.
    assert summary["products"][0]["base_quantity"] == 2_000_000_000
    assert summary["sales_total_minor"] == 2 * 1000 * 10_000_000_000
