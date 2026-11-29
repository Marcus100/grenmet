"""Edit and delete predefined CAP areas (#909).

A predefined area is copied into each alert area when it is used, so editing it
never changes an alert that already exists. Deleting it is refused while a
PUBLISHED alert uses it; drafts only lose the reference.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.cap.models import CapAlert, CapArea, CapInfo, CapLifecycleState

pytestmark = pytest.mark.asyncio

AREAS = "/api/v1/cap/areas/predefined"


def _area_payload(name: str = "Parish of St. George") -> dict[str, Any]:
    return {
        "name": name,
        "area_desc": "St. George parish",
        "polygons": [
            [[-61.75, 12.05], [-61.7, 12.1], [-61.68, 12.04], [-61.75, 12.05]]
        ],
        "geocodes": [{"value_name": "ISO3166-2:GD", "value": "GD-03"}],
        "is_active": True,
    }


async def _create_area(
    async_client: httpx.AsyncClient, headers: dict[str, str], name: str
) -> dict[str, Any]:
    response = await async_client.post(AREAS, headers=headers, json=_area_payload(name))
    assert response.status_code == 201, response.text
    return response.json()


def _alert_payload(area_id: str) -> dict[str, Any]:
    now = datetime.now(UTC)
    return {
        "sender": "cap@example.com",
        "sent": now.isoformat(),
        "status": "Actual",
        "msg_type": "Alert",
        "scope": "Public",
        "info": [
            {
                "language": "en",
                "categories": ["Met"],
                "event": "Heavy Rainfall",
                "urgency": "Expected",
                "severity": "Severe",
                "certainty": "Likely",
                "effective": now.isoformat(),
                "onset": (now + timedelta(minutes=30)).isoformat(),
                "expires": (now + timedelta(hours=6)).isoformat(),
                "headline": "Heavy rainfall warning",
                "description": "Heavy rainfall is expected.",
                "instruction": "Monitor official updates.",
                "areas": [
                    {
                        "kind": "POLYGON",
                        "area_desc": "St. George parish",
                        "predefined_area_id": area_id,
                        "polygons": [
                            [
                                [-61.8, 12.0],
                                [-61.7, 12.2],
                                [-61.6, 12.1],
                                [-61.8, 12.0],
                            ]
                        ],
                    }
                ],
            }
        ],
    }


async def _create_alert_using(
    async_client: httpx.AsyncClient, headers: dict[str, str], area_id: str
) -> str:
    response = await async_client.post(
        "/api/v1/cap/alerts", headers=headers, json=_alert_payload(area_id)
    )
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


async def _set_lifecycle(
    db_async: AsyncSession, alert_id: str, state: CapLifecycleState
) -> None:
    alert = await db_async.get(CapAlert, uuid.UUID(alert_id))
    assert alert is not None
    alert.lifecycle_state = state
    await db_async.commit()


async def test_patch_predefined_area_updates_fields(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    area = await _create_area(async_client, superuser_token_headers_async, "Old name")

    response = await async_client.patch(
        f"{AREAS}/{area['id']}",
        headers=superuser_token_headers_async,
        json={"name": "New name", "area_desc": "Renamed", "is_active": False},
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["name"] == "New name"
    assert body["area_desc"] == "Renamed"
    assert body["is_active"] is False
    # Fields not sent are kept.
    assert body["polygons"] == area["polygons"]
    listed = await async_client.get(AREAS, headers=superuser_token_headers_async)
    assert [item["name"] for item in listed.json()] == ["New name"]


async def test_patch_predefined_area_rejects_null_name(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    area = await _create_area(async_client, superuser_token_headers_async, "Keep me")

    response = await async_client.patch(
        f"{AREAS}/{area['id']}",
        headers=superuser_token_headers_async,
        json={"name": None},
    )

    assert response.status_code == 422, response.text
    listed = await async_client.get(AREAS, headers=superuser_token_headers_async)
    assert [item["name"] for item in listed.json()] == ["Keep me"]


async def test_patch_predefined_area_refuses_a_name_in_use(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    await _create_area(async_client, superuser_token_headers_async, "Taken")
    other = await _create_area(async_client, superuser_token_headers_async, "Free")

    response = await async_client.patch(
        f"{AREAS}/{other['id']}",
        headers=superuser_token_headers_async,
        json={"name": "Taken"},
    )

    assert response.status_code == 409, response.text


async def test_patch_unknown_predefined_area_is_not_found(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    response = await async_client.patch(
        f"{AREAS}/{uuid.uuid4()}",
        headers=superuser_token_headers_async,
        json={"name": "Nothing"},
    )

    assert response.status_code == 404, response.text


async def test_delete_unused_predefined_area(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    area = await _create_area(async_client, superuser_token_headers_async, "Unused")

    response = await async_client.delete(
        f"{AREAS}/{area['id']}", headers=superuser_token_headers_async
    )

    assert response.status_code == 204, response.text
    listed = await async_client.get(AREAS, headers=superuser_token_headers_async)
    assert listed.json() == []


async def test_delete_refused_while_a_published_alert_uses_the_area(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    superuser_token_headers_async: dict[str, str],
) -> None:
    area = await _create_area(async_client, superuser_token_headers_async, "In force")
    alert_id = await _create_alert_using(
        async_client, superuser_token_headers_async, area["id"]
    )
    await _set_lifecycle(db_async, alert_id, CapLifecycleState.PUBLISHED)

    response = await async_client.delete(
        f"{AREAS}/{area['id']}", headers=superuser_token_headers_async
    )

    assert response.status_code == 409, response.text
    listed = await async_client.get(AREAS, headers=superuser_token_headers_async)
    assert [item["id"] for item in listed.json()] == [area["id"]]


async def test_delete_allowed_when_only_a_draft_uses_the_area(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    superuser_token_headers_async: dict[str, str],
) -> None:
    area = await _create_area(async_client, superuser_token_headers_async, "Drafted")
    alert_id = await _create_alert_using(
        async_client, superuser_token_headers_async, area["id"]
    )

    response = await async_client.delete(
        f"{AREAS}/{area['id']}", headers=superuser_token_headers_async
    )

    assert response.status_code == 204, response.text
    # The draft survives and its area keeps its copied geometry, without the link.
    draft = await async_client.get(
        f"/api/v1/cap/alerts/{alert_id}", headers=superuser_token_headers_async
    )
    assert draft.status_code == 200, draft.text
    stored = (await db_async.execute(_area_rows_for(alert_id))).scalars().all()
    assert len(stored) == 1
    assert stored[0].predefined_area_id is None
    assert stored[0].polygons


async def test_delete_unknown_predefined_area_is_not_found(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
) -> None:
    response = await async_client.delete(
        f"{AREAS}/{uuid.uuid4()}", headers=superuser_token_headers_async
    )

    assert response.status_code == 404, response.text


async def test_edit_and_delete_need_settings_permission(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
    normal_user_token_headers_async: dict[str, str],
) -> None:
    area = await _create_area(async_client, superuser_token_headers_async, "Guarded")

    patched = await async_client.patch(
        f"{AREAS}/{area['id']}",
        headers=normal_user_token_headers_async,
        json={"name": "Hijacked"},
    )
    deleted = await async_client.delete(
        f"{AREAS}/{area['id']}", headers=normal_user_token_headers_async
    )

    assert patched.status_code == 403, patched.text
    assert deleted.status_code == 403, deleted.text


def _area_rows_for(alert_id: str) -> Any:
    return (
        select(CapArea)
        .join(CapInfo, CapArea.info_id == CapInfo.id)
        .where(CapInfo.alert_id == uuid.UUID(alert_id))
    )
