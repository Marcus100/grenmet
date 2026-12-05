"""Shared setup for the Salesbus tests: a route with stops and today's run."""

import uuid
from datetime import UTC, datetime
from typing import Any

import httpx

from tests.commerce.support import org_headers

SALESBUS_URL = "/api/v1/commerce/org/salesbus"
ROUTES_URL = f"{SALESBUS_URL}/routes"
RUNS_URL = f"{SALESBUS_URL}/runs"


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


async def create_route(
    client: httpx.AsyncClient,
    user: Any,
    org: Any,
    *,
    name: str = "North run",
    stops: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    resp = await client.post(
        ROUTES_URL,
        headers=org_headers(user, org, **{"Idempotency-Key": f"route-{name}"}),
        json={
            "name": name,
            "stops": stops
            or [
                {"label": "Corner Shop"},
                {"label": "Bay Mart"},
                {"label": "Hill Shop"},
            ],
        },
    )
    assert resp.status_code == 201, resp.text
    body: dict[str, Any] = resp.json()
    return body


async def start_run(
    client: httpx.AsyncClient, user: Any, org: Any, route_id: str
) -> httpx.Response:
    return await client.post(
        RUNS_URL, headers=org_headers(user, org), json={"route_id": route_id}
    )


async def route_and_run(
    client: httpx.AsyncClient, user: Any, org: Any
) -> tuple[dict[str, Any], dict[str, Any]]:
    route = await create_route(client, user, org)
    resp = await start_run(client, user, org, route["id"])
    assert resp.status_code == 201, resp.text
    return route, resp.json()


def visit_body(
    stop_id: str, lines: list[dict[str, Any]], **extra: Any
) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "stop_id": stop_id,
        "outcome": "visited",
        "arrived_at": now_iso(),
        "lines": lines,
        **extra,
    }
