"""Janitorial portal: permission gates, building scope and revision rules."""

from collections.abc import Callable
from uuid import uuid4

import httpx
import pytest

from tests.janitorial import test_portal_api as shared

BASE = shared.BASE
MANAGER = shared.MANAGER
SUPERVISOR = shared.SUPERVISOR
Accounts = shared.Accounts
api = shared.api  # the disposable-database fixture
accounts = shared.accounts  # stand-in for Barrels Login lookups

SOMEONE = uuid4()
AREA_BODY = {
    "sectionId": None,
    "name": "Renamed",
    "spaceType": "technical",
    "cleanlinessLevel": 3,
    "quantity": 1,
    "active": True,
    "expectedRevision": 1,
}
ASSIGNMENT = {
    "workDate": "2026-10-05",
    "shiftPatternId": 1,
    "staffId": str(SOMEONE),
    "zoneId": 1,
}


@pytest.mark.parametrize(
    ("method", "path", "body", "missing"),
    [
        ("GET", "/staff", None, "janitorial.view"),
        (
            "GET",
            "/shifts?site=GND&from=2026-10-05&to=2026-10-05",
            None,
            "janitorial.view",
        ),
        (
            "POST",
            "/buildings",
            {"siteId": 1, "name": "X"},
            "janitorial.catalogue.manage",
        ),
        (
            "POST",
            "/sections",
            {"buildingId": 1, "name": "X"},
            "janitorial.catalogue.manage",
        ),
        (
            "POST",
            "/areas",
            {"buildingId": 1, "name": "X"},
            "janitorial.catalogue.manage",
        ),
        (
            "POST",
            "/areas/10/tasks",
            {
                "activity": "Sweep",
                "frequency": {"count": 1, "periodValue": 1, "periodUnit": "day"},
            },
            "janitorial.catalogue.manage",
        ),
        ("POST", "/contractors", {"name": "X"}, "janitorial.staff.manage"),
        (
            "PATCH",
            f"/contractors/{SOMEONE}",
            {"name": "X", "active": True, "expectedRevision": 1},
            "janitorial.staff.manage",
        ),
        (
            "POST",
            "/staff",
            {"email": "a@example.com", "contractorId": str(SOMEONE)},
            "janitorial.staff.manage",
        ),
        (
            "POST",
            "/grants",
            {"email": "a@example.com", "buildingIds": [1]},
            "janitorial.scope.manage",
        ),
        ("POST", f"/grants/{SOMEONE}/revoke", None, "janitorial.scope.manage"),
        (
            "POST",
            "/shift-patterns",
            {"siteId": 1, "name": "X", "startsAt": "06:00", "endsAt": "14:00"},
            "janitorial.shifts.manage",
        ),
        (
            "POST",
            "/zones",
            {"siteId": 1, "name": "X", "areaIds": []},
            "janitorial.shifts.manage",
        ),
        ("POST", "/shift-assignments", ASSIGNMENT, "janitorial.shifts.manage"),
    ],
)
async def test_each_action_needs_its_own_permission(
    api: Callable[..., httpx.AsyncClient],
    method: str,
    path: str,
    body: dict | None,
    missing: str,
) -> None:
    # Holding every other janitorial key is not enough: keys are not interchangeable.
    keys = tuple(key for key in MANAGER if key != missing)
    async with api(*keys) as client:
        response = await client.request(method, f"{BASE}{path}", json=body)
    assert response.status_code == 403, response.text


async def test_building_grants_limit_catalogue_edits_to_granted_buildings(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    editor = accounts.add("ed@gaa.example.com", "Eve", "Editor")
    keys = ("janitorial.view", "janitorial.catalogue.manage")
    task = {
        "activity": "Clean Mirrors",
        "frequency": {"count": 1, "periodValue": 1, "periodUnit": "day"},
    }
    async with api(*MANAGER) as client:
        await client.post(
            f"{BASE}/grants", json={"email": "ed@gaa.example.com", "buildingIds": [1]}
        )
    async with api(*keys, user_id=editor.id) as client:
        outside = {
            "section": await client.post(
                f"{BASE}/sections", json={"buildingId": 2, "name": "Nope"}
            ),
            "area": await client.post(
                f"{BASE}/areas", json={"buildingId": 2, "name": "Nope"}
            ),
            "task": await client.post(f"{BASE}/areas/20/tasks", json=task),
            "building": await client.patch(
                f"{BASE}/buildings/2",
                json={
                    "name": "Tower",
                    "kind": "auxiliary",
                    "active": True,
                    "expectedRevision": 1,
                },
            ),
        }
        inside = {
            "section": await client.post(
                f"{BASE}/sections", json={"buildingId": 1, "name": "Arrivals"}
            ),
            "task": await client.post(f"{BASE}/areas/10/tasks", json=task),
            "edit_task": await client.patch(
                f"{BASE}/tasks/100",
                json={**task, "active": False, "expectedRevision": 1},
            ),
        }
    for name, response in outside.items():
        assert response.status_code == 403, name
    assert inside["section"].status_code == 201
    assert inside["task"].status_code == 201
    assert inside["edit_task"].status_code == 200
    assert inside["edit_task"].json()["active"] is False
    assert inside["edit_task"].json()["revision"] == 2


async def test_revoking_a_grant_removes_building_access(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    editor = accounts.add("ed@gaa.example.com", "Eve", "Editor")
    keys = ("janitorial.view", "janitorial.catalogue.manage")
    async with api(*MANAGER) as client:
        granted = await client.post(
            f"{BASE}/grants", json={"email": "ed@gaa.example.com", "buildingIds": [1]}
        )
        grant_id = granted.json()[0]["id"]
    async with api(*keys, user_id=editor.id) as client:
        before = await client.patch(f"{BASE}/areas/11", json=AREA_BODY)
        assert before.status_code == 200
    async with api(*MANAGER) as client:
        assert (
            await client.post(f"{BASE}/grants/{grant_id}/revoke")
        ).status_code == 204
        assert (
            await client.post(f"{BASE}/grants/{grant_id}/revoke")
        ).status_code == 404
    async with api(*keys, user_id=editor.id) as client:
        after = await client.patch(
            f"{BASE}/areas/11", json={**AREA_BODY, "expectedRevision": 2}
        )
        access = (await client.get(f"{BASE}/access")).json()
        catalogue = (await client.get(f"{BASE}/catalogue")).json()
    assert after.status_code == 403
    assert access["buildingIds"] == []
    assert catalogue["buildings"] == []


async def test_grants_need_a_known_account_and_building(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    accounts.add("sup@gaa.example.com", "Sam", "Supervisor")
    async with api(*MANAGER) as client:
        no_account = await client.post(
            f"{BASE}/grants",
            json={"email": "ghost@gaa.example.com", "buildingIds": [1]},
        )
        no_building = await client.post(
            f"{BASE}/grants",
            json={"email": "sup@gaa.example.com", "buildingIds": [1, 999]},
        )
        listing = (await client.get(f"{BASE}/grants")).json()
    assert no_account.status_code == 404
    assert no_building.status_code == 404
    # A bad request grants nothing, not even the valid building.
    assert listing == []


async def test_contractor_and_staff_revisions_and_active_rules(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    accounts.add("maria@cleanco.example.com", "Maria", "Joseph")
    async with api(*MANAGER) as client:
        contractor = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
        duplicate = await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        stale = await client.patch(
            f"{BASE}/contractors/{contractor['id']}",
            json={"name": "CleanCo", "active": True, "expectedRevision": 7},
        )
        retired = await client.patch(
            f"{BASE}/contractors/{contractor['id']}",
            json={"name": "CleanCo", "active": False, "expectedRevision": 1},
        )
        # A retired contractor cannot take on new staff.
        onboard = await client.post(
            f"{BASE}/staff",
            json={
                "email": "maria@cleanco.example.com",
                "contractorId": contractor["id"],
            },
        )
        ghost = await client.patch(
            f"{BASE}/contractors/{uuid4()}",
            json={"name": "X", "active": True, "expectedRevision": 1},
        )
        other = (
            await client.post(f"{BASE}/contractors", json={"name": "BrightCo"})
        ).json()
        member = (
            await client.post(
                f"{BASE}/staff",
                json={
                    "email": "maria@cleanco.example.com",
                    "contractorId": other["id"],
                },
            )
        ).json()
        body = {
            "contractorId": other["id"],
            "role": member["role"],
            "badgeNo": "B-1",
            "active": True,
        }
        stale_staff = await client.patch(
            f"{BASE}/staff/{member['id']}", json={**body, "expectedRevision": 9}
        )
        to_retired = await client.patch(
            f"{BASE}/staff/{member['id']}",
            json={**body, "contractorId": contractor["id"], "expectedRevision": 1},
        )
        updated = await client.patch(
            f"{BASE}/staff/{member['id']}", json={**body, "expectedRevision": 1}
        )
        deactivated = await client.patch(
            f"{BASE}/staff/{member['id']}",
            json={**body, "active": False, "expectedRevision": 2},
        )
    assert duplicate.status_code == 409
    assert stale.status_code == 409
    assert retired.status_code == 200 and retired.json()["active"] is False
    assert retired.json()["revision"] == 2
    assert onboard.status_code == 404
    assert ghost.status_code == 404
    assert stale_staff.status_code == 409
    assert to_retired.status_code == 404
    assert updated.json()["badgeNo"] == "B-1" and updated.json()["revision"] == 2
    assert deactivated.json()["active"] is False


async def test_supervisor_cannot_schedule_or_cancel_work_in_other_buildings(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    supervisor = accounts.add("sup@gaa.example.com", "Sam", "Supervisor")
    accounts.add("maria@cleanco.example.com", "Maria", "Joseph")
    async with api(*MANAGER) as client:
        contractor = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
        staff = (
            await client.post(
                f"{BASE}/staff",
                json={
                    "email": "maria@cleanco.example.com",
                    "contractorId": contractor["id"],
                },
            )
        ).json()
        pattern = (
            await client.post(
                f"{BASE}/shift-patterns",
                json={
                    "siteId": 1,
                    "name": "Day",
                    "startsAt": "06:00",
                    "endsAt": "14:00",
                },
            )
        ).json()
        terminal_zone = (
            await client.post(
                f"{BASE}/zones", json={"siteId": 1, "name": "Terminal", "areaIds": [10]}
            )
        ).json()
        tower_zone = (
            await client.post(
                f"{BASE}/zones", json={"siteId": 1, "name": "Tower", "areaIds": [20]}
            )
        ).json()
        tower_work = (
            await client.post(
                f"{BASE}/shift-assignments",
                json={
                    "workDate": "2026-10-05",
                    "shiftPatternId": pattern["id"],
                    "staffId": staff["id"],
                    "zoneId": tower_zone["id"],
                },
            )
        ).json()
        await client.post(
            f"{BASE}/grants", json={"email": "sup@gaa.example.com", "buildingIds": [1]}
        )

    def booking(zone_id: int) -> dict:
        return {
            "workDate": "2026-10-06",
            "shiftPatternId": pattern["id"],
            "staffId": staff["id"],
            "zoneId": zone_id,
        }

    async with api(*SUPERVISOR, user_id=supervisor.id) as client:
        into_tower = await client.post(
            f"{BASE}/shift-assignments", json=booking(tower_zone["id"])
        )
        cancel_tower = await client.patch(
            f"{BASE}/shift-assignments/{tower_work['id']}",
            json={
                "shiftPatternId": pattern["id"],
                "zoneId": tower_zone["id"],
                "status": "cancelled",
                "expectedRevision": 1,
            },
        )
        into_terminal = await client.post(
            f"{BASE}/shift-assignments", json=booking(terminal_zone["id"])
        )
        board = (
            await client.get(
                f"{BASE}/shifts",
                params={"site": "GND", "from": "2026-10-05", "to": "2026-10-06"},
            )
        ).json()
        edit_zone = await client.patch(
            f"{BASE}/zones/{tower_zone['id']}",
            json={
                "name": "Tower",
                "areaIds": [20],
                "active": False,
                "expectedRevision": 1,
            },
        )
        pattern_edit = await client.patch(
            f"{BASE}/shift-patterns/{pattern['id']}",
            json={
                "name": "Day",
                "startsAt": "06:00",
                "endsAt": "06:00",
                "active": True,
                "expectedRevision": 1,
            },
        )
    assert into_tower.status_code == 403
    assert cancel_tower.status_code == 403
    assert edit_zone.status_code == 403
    assert into_terminal.status_code == 201
    # The supervisor's board holds only the terminal zone and its work.
    assert [zone["name"] for zone in board["zones"]] == ["Terminal"]
    assert [row["id"] for row in board["assignments"]] == [into_terminal.json()["id"]]
    assert pattern_edit.status_code == 422


async def test_assignments_reject_unknown_inactive_or_mismatched_references(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    accounts.add("maria@cleanco.example.com", "Maria", "Joseph")
    async with api(*MANAGER) as client:
        contractor = (
            await client.post(f"{BASE}/contractors", json={"name": "CleanCo"})
        ).json()
        staff = (
            await client.post(
                f"{BASE}/staff",
                json={
                    "email": "maria@cleanco.example.com",
                    "contractorId": contractor["id"],
                },
            )
        ).json()
        pattern = (
            await client.post(
                f"{BASE}/shift-patterns",
                json={
                    "siteId": 1,
                    "name": "Day",
                    "startsAt": "06:00",
                    "endsAt": "14:00",
                },
            )
        ).json()
        zone = (
            await client.post(
                f"{BASE}/zones", json={"siteId": 1, "name": "T", "areaIds": [10]}
            )
        ).json()
        cruise_pattern = (
            await client.post(
                f"{BASE}/shift-patterns",
                json={
                    "siteId": 2,
                    "name": "Cruise",
                    "startsAt": "06:00",
                    "endsAt": "14:00",
                },
            )
        ).json()
        base = {
            "workDate": "2026-10-05",
            "shiftPatternId": pattern["id"],
            "staffId": staff["id"],
            "zoneId": zone["id"],
        }
        unknown_staff = await client.post(
            f"{BASE}/shift-assignments", json={**base, "staffId": str(uuid4())}
        )
        unknown_zone = await client.post(
            f"{BASE}/shift-assignments", json={**base, "zoneId": 9999}
        )
        other_site = await client.post(
            f"{BASE}/shift-assignments",
            json={**base, "shiftPatternId": cruise_pattern["id"]},
        )
        await client.patch(
            f"{BASE}/staff/{staff['id']}",
            json={
                "contractorId": contractor["id"],
                "role": staff["role"],
                "badgeNo": None,
                "active": False,
                "expectedRevision": 1,
            },
        )
        inactive = await client.post(f"{BASE}/shift-assignments", json=base)
    assert unknown_staff.status_code == 404
    assert unknown_zone.status_code == 404
    assert other_site.status_code == 422
    assert inactive.status_code == 404
