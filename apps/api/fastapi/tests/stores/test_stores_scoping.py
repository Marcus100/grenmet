"""Stores: organisation scoping, requester-only edits, decision and delivery guards."""

import uuid

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import RoleAssignmentScope
from src.staff.models import Organisation
from tests.factories import (
    assign_role,
    make_department,
    make_employee,
    make_role_with_permission,
    make_user,
)
from tests.stores.test_stores import (
    API,
    auth,
    keeper,
    level,
    staff,
    stocked_item,
    submitted,
)


async def _approved(
    client: httpx.AsyncClient, db: AsyncSession, quantity: int = 10
) -> tuple[dict, str, str, object]:
    store = await keeper(db)
    item_id, location_id = await stocked_item(client, store)
    requester = await staff(db, "dept_a", "stores.view", "stores.request")
    approver = await staff(db, "dept_a", "stores.view", "stores.approve")
    created = await submitted(client, requester, item_id, quantity)
    approved = await client.post(
        f"{API}/requisitions/{created['id']}/approve", headers=auth(approver), json={}
    )
    assert approved.status_code == 200, approved.text
    return created, item_id, location_id, store


async def test_other_organisation_cannot_see_or_touch_stores_data(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    store = await keeper(db_async)
    item_id, location_id = await stocked_item(async_client, store)
    requester = await staff(db_async, "dept_a", "stores.view", "stores.request")
    created = await submitted(async_client, requester, item_id)

    db_async.add(Organisation(id="other_org", code="OTHERORG", name="Other employer"))
    await db_async.commit()
    await make_department(db_async, "dept_x", organisation_id="other_org")
    outsider = await make_user(db_async)
    await make_employee(db_async, user=outsider, department_id="dept_x")
    role, _ = await make_role_with_permission(
        db_async, "stores.view", "stores.manage", "stores.approve"
    )
    await assign_role(
        db_async,
        user=outsider,
        role=role,
        scope=RoleAssignmentScope.ALL,
        organisation_id="other_org",
    )
    headers = auth(outsider)

    for path in ("items", "stock", "stock-movements", "requisitions"):
        listed = await async_client.get(f"{API}/{path}", headers=headers)
        assert listed.status_code == 200, path
        assert listed.json()["count"] == 0, path
    assert (await async_client.get(f"{API}/locations", headers=headers)).json()[
        "count"
    ] == 0
    assert (
        await async_client.get(f"{API}/requisitions/{created['id']}", headers=headers)
    ).status_code == 404

    # An outside manager cannot reach the other organisation's catalogue by id.
    receipt = await async_client.post(
        f"{API}/stock-movements",
        headers=headers,
        json={
            "item_id": item_id,
            "location_id": location_id,
            "kind": "RECEIPT",
            "quantity": 1,
        },
    )
    assert receipt.status_code == 404
    renamed = await async_client.patch(
        f"{API}/items/{item_id}", headers=headers, json={"name": "Hijacked"}
    )
    assert renamed.status_code == 404
    assert await level(db_async, item_id, location_id) == 50

    # SKUs are unique per organisation, not globally.
    same_sku = await async_client.post(
        f"{API}/items",
        headers=headers,
        json={"sku": "PEN-1", "name": "Mine", "category": "C", "unit": "ea"},
    )
    assert same_sku.status_code == 201


async def test_only_the_requester_may_edit_submit_or_cancel(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    store = await keeper(db_async)
    item_id, _ = await stocked_item(async_client, store)
    requester = await staff(db_async, "dept_a", "stores.view", "stores.request")
    approver = await staff(
        db_async, "dept_a", "stores.view", "stores.request", "stores.approve"
    )
    created = await submitted(async_client, requester, item_id)
    url = f"{API}/requisitions/{created['id']}"

    # The approver can read it but is not its owner.
    assert (await async_client.get(url, headers=auth(approver))).status_code == 200
    edit = await async_client.patch(
        url,
        headers=auth(approver),
        json={"lines": [{"item_id": item_id, "quantity": 1}]},
    )
    assert edit.status_code == 403
    cancel = await async_client.post(f"{url}/cancel", headers=auth(approver))
    assert cancel.status_code == 403
    assert (await async_client.get(url, headers=auth(requester))).json()[
        "status"
    ] == "SUBMITTED"

    # A private draft is invisible to everyone but its owner (404, not 403).
    draft = await async_client.post(
        f"{API}/requisitions",
        headers=auth(requester),
        json={"lines": [{"item_id": item_id, "quantity": 1}]},
    )
    draft_url = f"{API}/requisitions/{draft.json()['id']}"
    assert (
        await async_client.post(f"{draft_url}/submit", headers=auth(approver))
    ).status_code == 404


async def test_approval_quantity_and_state_guards(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    store = await keeper(db_async)
    item_id, _ = await stocked_item(async_client, store)
    requester = await staff(db_async, "dept_a", "stores.view", "stores.request")
    approver = await staff(db_async, "dept_a", "stores.view", "stores.approve")
    created = await submitted(async_client, requester, item_id, 5)
    url = f"{API}/requisitions/{created['id']}/approve"
    line_id = created["lines"][0]["id"]

    raised = await async_client.post(
        url,
        headers=auth(approver),
        json={"lines": [{"line_id": line_id, "approved_quantity": 6}]},
    )
    assert raised.status_code == 422
    zeroed = await async_client.post(
        url,
        headers=auth(approver),
        json={"lines": [{"line_id": line_id, "approved_quantity": 0}]},
    )
    assert zeroed.status_code == 422
    unknown = await async_client.post(
        url,
        headers=auth(approver),
        json={"lines": [{"line_id": str(uuid.uuid4()), "approved_quantity": 1}]},
    )
    assert unknown.status_code == 422
    still = await async_client.get(
        f"{API}/requisitions/{created['id']}", headers=auth(approver)
    )
    assert still.json()["status"] == "SUBMITTED"

    first = await async_client.post(url, headers=auth(approver), json={})
    assert first.status_code == 200
    again = await async_client.post(url, headers=auth(approver), json={})
    assert again.status_code == 409
    late_reject = await async_client.post(
        f"{API}/requisitions/{created['id']}/reject",
        headers=auth(approver),
        json={"note": "too late"},
    )
    assert late_reject.status_code == 409


async def test_delivery_guards_and_completion(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    created, item_id, location_id, store = await _approved(async_client, db_async)
    url = f"{API}/requisitions/{created['id']}/deliver"
    line_id = created["lines"][0]["id"]
    headers = auth(store)

    over = await async_client.post(
        url,
        headers=headers,
        json={
            "location_id": location_id,
            "lines": [{"line_id": line_id, "quantity": 11}],
        },
    )
    assert over.status_code == 422
    assert await level(db_async, item_id, location_id) == 50

    ghost = await async_client.post(
        url,
        headers=headers,
        json={
            "location_id": str(uuid.uuid4()),
            "lines": [{"line_id": line_id, "quantity": 1}],
        },
    )
    assert ghost.status_code == 404

    retired = await async_client.patch(
        f"{API}/locations/{location_id}", headers=headers, json={"is_active": False}
    )
    assert retired.status_code == 200
    closed = await async_client.post(
        url,
        headers=headers,
        json={
            "location_id": location_id,
            "lines": [{"line_id": line_id, "quantity": 1}],
        },
    )
    assert closed.status_code == 409
    await async_client.patch(
        f"{API}/locations/{location_id}", headers=headers, json={"is_active": True}
    )

    done = await async_client.post(
        url,
        headers=headers,
        json={
            "location_id": location_id,
            "lines": [{"line_id": line_id, "quantity": 10}],
        },
    )
    assert done.status_code == 200, done.text
    assert done.json()["status"] == "DELIVERED"
    assert await level(db_async, item_id, location_id) == 40
    after = await async_client.post(
        url,
        headers=headers,
        json={
            "location_id": location_id,
            "lines": [{"line_id": line_id, "quantity": 1}],
        },
    )
    assert after.status_code == 409

    ledger = await async_client.get(
        f"{API}/stock-movements",
        headers=headers,
        params={"requisition_id": created["id"]},
    )
    assert ledger.json()["count"] == 1
    assert ledger.json()["data"][0]["quantity_delta"] == -10


async def test_submitted_requisition_cannot_be_delivered(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    store = await keeper(db_async)
    item_id, location_id = await stocked_item(async_client, store)
    requester = await staff(db_async, "dept_a", "stores.view", "stores.request")
    created = await submitted(async_client, requester, item_id)
    response = await async_client.post(
        f"{API}/requisitions/{created['id']}/deliver",
        headers=auth(store),
        json={
            "location_id": location_id,
            "lines": [{"line_id": created["lines"][0]["id"], "quantity": 1}],
        },
    )
    assert response.status_code == 409
    assert await level(db_async, item_id, location_id) == 50


async def test_requisition_list_visibility_and_filters(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    store = await keeper(db_async)
    item_id, _ = await stocked_item(async_client, store)
    requester = await staff(db_async, "dept_a", "stores.view", "stores.request")
    approver = await staff(
        db_async, "dept_a", "stores.view", "stores.request", "stores.approve"
    )
    sent = await submitted(async_client, requester, item_id, 1)
    draft = await async_client.post(
        f"{API}/requisitions",
        headers=auth(requester),
        json={"lines": [{"item_id": item_id, "quantity": 2}]},
    )
    own = await submitted(async_client, approver, item_id, 3)

    def ids(response: httpx.Response) -> set[str]:
        return {row["id"] for row in response.json()["data"]}

    requester_list = await async_client.get(
        f"{API}/requisitions", headers=auth(requester)
    )
    assert ids(requester_list) == {sent["id"], draft.json()["id"]}

    # The approver sees submitted work of the department, never someone's draft.
    seen = await async_client.get(f"{API}/requisitions", headers=auth(approver))
    assert ids(seen) == {sent["id"], own["id"]}
    mine = await async_client.get(
        f"{API}/requisitions", headers=auth(approver), params={"mine": "true"}
    )
    assert ids(mine) == {own["id"]}
    submitted_only = await async_client.get(
        f"{API}/requisitions",
        headers=auth(requester),
        params={"status": "DRAFT"},
    )
    assert ids(submitted_only) == {draft.json()["id"]}
    other_dept = await async_client.get(
        f"{API}/requisitions",
        headers=auth(approver),
        params={"department_id": "dept_elsewhere"},
    )
    assert other_dept.json()["count"] == 0


async def test_stock_movement_and_location_rules(
    db_async: AsyncSession, async_client: httpx.AsyncClient
) -> None:
    store = await keeper(db_async)
    item_id, location_id = await stocked_item(async_client, store, quantity=5)
    headers = auth(store)
    base = {"item_id": item_id, "location_id": location_id}

    no_reason = await async_client.post(
        f"{API}/stock-movements",
        headers=headers,
        json={**base, "kind": "ISSUE", "quantity": 1},
    )
    assert no_reason.status_code == 422
    zero = await async_client.post(
        f"{API}/stock-movements",
        headers=headers,
        json={**base, "kind": "RECEIPT", "quantity": 0},
    )
    assert zero.status_code == 422

    duplicate = await async_client.post(
        f"{API}/locations",
        headers=headers,
        json={"code": "main-x", "name": "Dup"},
    )
    assert duplicate.status_code == 201
    clash = await async_client.post(
        f"{API}/locations",
        headers=headers,
        json={"code": "MAIN-X", "name": "Clash"},
    )
    assert clash.status_code == 409

    await async_client.patch(
        f"{API}/items/{item_id}", headers=headers, json={"is_active": False}
    )
    inactive = await async_client.post(
        f"{API}/stock-movements",
        headers=headers,
        json={**base, "kind": "RECEIPT", "quantity": 1},
    )
    assert inactive.status_code == 409
    assert await level(db_async, item_id, location_id) == 5
