"""Transport timetable: permission gates, draft isolation and state guards."""

from collections.abc import Callable

import httpx
import pytest

from src.transport.timetable import service
from tests.transport import test_timetable as shared

BASE = shared.BASE
MANAGER = shared.MANAGER
api = shared.api  # the disposable-database fixture
_trip = shared._trip


async def _draft(client: httpx.AsyncClient, label: str = "Draft") -> int:
    response = await client.post(f"{BASE}/timetable/versions", json={"label": label})
    assert response.status_code == 201, response.text
    return response.json()["version"]["id"]


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/routes", {"number": 9, "name": "Nine"}),
        ("PUT", "/routes/1", {"number": 1, "name": "One"}),
        ("PUT", "/stops/1", {"code": "AIRPORT", "name": "Airport"}),
        ("POST", "/timetable/versions", {"label": "No"}),
        ("PUT", "/timetable/versions/1", {"label": "No"}),
        ("POST", "/timetable/versions/1/discard", None),
        ("POST", "/timetable/versions/1/trips", shared._trip()),
        ("PUT", "/timetable/versions/1/trips/10", shared._trip()),
        ("DELETE", "/timetable/versions/1/trips/10", None),
    ],
)
async def test_every_edit_needs_the_manage_permission(
    api: Callable[..., httpx.AsyncClient],
    method: str,
    path: str,
    body: dict | None,
) -> None:
    # View and publish alone never allow editing the registry or a draft.
    async with api("transport.view", "transport.timetable.publish") as client:
        response = await client.request(method, f"{BASE}{path}", json=body)
    assert response.status_code == 403, response.text


async def test_publish_needs_a_draft_to_exist_and_view_gates_detail(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api() as client:
        assert (await client.get(f"{BASE}/timetable/versions/1")).status_code == 403
    async with api("transport.view") as client:
        assert (await client.get(f"{BASE}/timetable/versions/1")).status_code == 200
        missing = await client.get(f"{BASE}/timetable/versions/99999")
        assert missing.status_code == 404
    async with api("transport.timetable.publish") as client:
        # Publishing without the manage key is allowed by permission but not by state.
        published = await client.post(
            f"{BASE}/timetable/versions/1/publish",
            json={"effectiveDate": service.today().isoformat()},
        )
    assert published.status_code == 409


async def test_published_and_discarded_versions_are_frozen(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        draft_id = await _draft(client, "Soon discarded")
        await client.post(f"{BASE}/timetable/versions/{draft_id}/discard")

        for method, path, body in (
            ("PUT", f"/timetable/versions/{draft_id}", {"label": "Edited"}),
            ("POST", f"/timetable/versions/{draft_id}/discard", None),
            (
                "POST",
                f"/timetable/versions/{draft_id}/publish",
                {"effectiveDate": service.today().isoformat()},
            ),
            ("POST", f"/timetable/versions/{draft_id}/trips", _trip()),
            # Version 1 is the published first version.
            ("PUT", "/timetable/versions/1", {"label": "Edited"}),
            ("POST", "/timetable/versions/1/discard", None),
        ):
            response = await client.request(method, f"{BASE}{path}", json=body)
            assert response.status_code == 409, (method, path, response.text)
        versions = (await client.get(f"{BASE}/timetable/versions")).json()
    assert {v["id"]: v["state"] for v in versions}[draft_id] == "discarded"


async def test_an_empty_draft_cannot_be_published(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        draft_id = await _draft(client)
        detail = (await client.get(f"{BASE}/timetable/versions/{draft_id}")).json()
        for trip in detail["trips"]:
            removed = await client.delete(
                f"{BASE}/timetable/versions/{draft_id}/trips/{trip['id']}"
            )
            assert removed.status_code == 204
        emptied = (await client.get(f"{BASE}/timetable/versions/{draft_id}")).json()
        assert emptied["trips"] == []
        assert "no_trips" in {issue["code"] for issue in emptied["issues"]}
        blocked = await client.post(
            f"{BASE}/timetable/versions/{draft_id}/publish",
            json={"effectiveDate": service.today().isoformat()},
        )
        assert blocked.status_code == 422
        # The timetable in force is untouched by editing the draft copy.
        current = (await client.get(f"{BASE}/timetable/current")).json()
    assert current["version"]["id"] != draft_id
    assert len(current["trips"]) == 2


async def test_trips_are_scoped_to_their_own_draft(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        draft_id = await _draft(client)
        current_trip = (await client.get(f"{BASE}/timetable/versions/1")).json()[
            "trips"
        ][0]["id"]
        # A trip of the published version cannot be reached through the draft.
        replace = await client.put(
            f"{BASE}/timetable/versions/{draft_id}/trips/{current_trip}",
            json=_trip(),
        )
        assert replace.status_code == 404
        delete = await client.delete(
            f"{BASE}/timetable/versions/{draft_id}/trips/{current_trip}"
        )
        assert delete.status_code == 404
        unknown = await client.delete(
            f"{BASE}/timetable/versions/{draft_id}/trips/999999"
        )
        assert unknown.status_code == 404
        still = (await client.get(f"{BASE}/timetable/versions/1")).json()
    assert len(still["trips"]) == 2


async def test_registry_updates_check_existence_and_conflicts(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api(*MANAGER) as client:
        ghost_route = await client.put(
            f"{BASE}/routes/9999", json={"number": 5, "name": "Ghost"}
        )
        assert ghost_route.status_code == 404
        ghost_stop = await client.put(
            f"{BASE}/stops/9999", json={"code": "GHOST", "name": "Ghost"}
        )
        assert ghost_stop.status_code == 404
        clash = await client.put(
            f"{BASE}/routes/6", json={"number": 1, "name": "Mardigras"}
        )
        assert clash.status_code == 409
        stop_clash = await client.put(
            f"{BASE}/stops/2", json={"code": "AIRPORT", "name": "Market Square"}
        )
        assert stop_clash.status_code == 409
        retired = await client.put(
            f"{BASE}/routes/6",
            json={"number": 6, "name": "Mardigras", "active": False},
        )
        assert retired.status_code == 200 and retired.json()["active"] is False
