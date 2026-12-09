"""Cleaner endpoints: own shifts, signed-QR area visits, tenant and own-record isolation."""

from collections.abc import Callable
from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import httpx
import pytest

from src.janitorial.work import qr
from src.main import app

from .test_portal_api import BASE, MANAGER, Accounts

TODAY = datetime.now(ZoneInfo("America/Grenada")).date()
WORK = ("janitorial.work",)


async def _roster(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> dict[str, UUID]:
    """Two contractor cleaners in different zones, one shift each today."""
    maria = accounts.add("maria@cleanco.example.com", "Maria", "Joseph")
    other = accounts.add("sam@othercleaners.example.com", "Sam", "Roberts")
    async with api(*MANAGER) as client:
        ids: dict[str, UUID] = {"maria": maria.id, "sam": other.id}
        night = (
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
        for person, company, zone_name, areas in (
            ("maria", "CleanCo", "Terminal restrooms", [10, 11]),
            ("sam", "Other Cleaners", "Tower", [20]),
        ):
            contractor = await client.post(
                f"{BASE}/contractors", json={"name": company}
            )
            email = f"{person}@{'cleanco' if person == 'maria' else 'othercleaners'}.example.com"
            staff = await client.post(
                f"{BASE}/staff",
                json={"email": email, "contractorId": contractor.json()["id"]},
            )
            zone = await client.post(
                f"{BASE}/zones",
                json={"siteId": 1, "name": zone_name, "areaIds": areas},
            )
            await client.post(
                f"{BASE}/shift-assignments",
                json={
                    "workDate": TODAY.isoformat(),
                    "shiftPatternId": night["id"],
                    "staffId": staff.json()["id"],
                    "zoneId": zone.json()["id"],
                },
            )
            ids[f"{person}-staff"] = UUID(staff.json()["id"])
    return ids


def _code(area_id: int) -> str:
    return qr.sign_area(f"GND-A{area_id:04d}")


async def _area_code(api: Callable[..., httpx.AsyncClient], area_id: int) -> str:
    async with api(*MANAGER) as client:
        found = await client.get(f"{BASE}/areas/{area_id}/qr")
    assert found.status_code == 200, found.text
    return found.json()["token"]


async def test_a_cleaner_sees_only_their_own_shifts(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    async with api(*WORK, user_id=ids["maria"]) as client:
        mine = (await client.get(f"{BASE}/me/shift-assignments")).json()
    async with api(*WORK, user_id=ids["sam"]) as client:
        theirs = (await client.get(f"{BASE}/me/shift-assignments")).json()
    assert [row["zoneName"] for row in mine] == ["Terminal restrooms"]
    assert sorted(area["id"] for area in mine[0]["areas"]) == [10, 11]
    assert mine[0]["shiftName"] == "Day"
    assert [row["zoneName"] for row in theirs] == ["Tower"]


async def test_cancelled_shifts_are_not_listed(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    async with api(*MANAGER) as client:
        board = (
            await client.get(
                f"{BASE}/shifts",
                params={
                    "site": "GND",
                    "from": TODAY.isoformat(),
                    "to": TODAY.isoformat(),
                },
            )
        ).json()
        row = next(
            a for a in board["assignments"] if a["staffId"] == str(ids["maria-staff"])
        )
        await client.patch(
            f"{BASE}/shift-assignments/{row['id']}",
            json={
                "shiftPatternId": row["shiftPatternId"],
                "zoneId": row["zoneId"],
                "status": "cancelled",
                "expectedRevision": row["revision"],
            },
        )
    async with api(*WORK, user_id=ids["maria"]) as client:
        assert (await client.get(f"{BASE}/me/shift-assignments")).json() == []


async def test_shift_range_is_bounded(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    async with api(*WORK, user_id=ids["maria"]) as client:
        wide = await client.get(
            f"{BASE}/me/shift-assignments",
            params={
                "from": TODAY.isoformat(),
                "to": (TODAY + timedelta(days=90)).isoformat(),
            },
        )
    assert wide.status_code == 422


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "me/shift-assignments"),
        ("GET", "me/visits"),
        ("POST", "me/visits"),
        ("POST", f"me/visits/{UUID(int=1)}/complete"),
    ],
)
async def test_cleaner_routes_need_the_work_key_and_a_staff_record(
    api: Callable[..., httpx.AsyncClient],
    accounts: Accounts,
    method: str,
    path: str,
) -> None:
    ids = await _roster(api, accounts)
    body = (
        {"json": {"qrToken": "x"}} if method == "POST" and path == "me/visits" else {}
    )
    # Everything except the work key: refused.
    async with api("janitorial.view", *MANAGER[1:], user_id=ids["maria"]) as client:
        assert (
            await client.request(method, f"{BASE}/{path}", **body)
        ).status_code == 403
    # The key without being cleaning staff: refused.
    async with api(*WORK) as client:
        assert (
            await client.request(method, f"{BASE}/{path}", **body)
        ).status_code == 403


async def test_signed_out_callers_are_refused() -> None:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://test",
    ) as client:
        for path in ("me/shift-assignments", "me/visits"):
            assert (await client.get(f"{BASE}/{path}")).status_code == 401, path


async def test_scanning_a_signed_code_records_a_visit_with_server_time(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    token = await _area_code(api, 10)
    async with api(*WORK, user_id=ids["maria"]) as client:
        started = await client.post(
            f"{BASE}/me/visits",
            json={"qrToken": token, "startedAt": "2001-01-01T00:00:00Z"},
        )
        visit = started.json()
        done = await client.post(f"{BASE}/me/visits/{visit['id']}/complete")
        again = await client.post(f"{BASE}/me/visits/{visit['id']}/complete")
        listed = (await client.get(f"{BASE}/me/visits")).json()
    assert started.status_code == 201
    assert visit["areaId"] == 10 and visit["completedAt"] is None
    assert visit["startedAt"].startswith(str(TODAY.year))
    assert done.status_code == 200 and done.json()["completedAt"] is not None
    assert again.json()["completedAt"] == done.json()["completedAt"]
    assert [row["id"] for row in listed] == [visit["id"]]


async def test_a_second_open_visit_at_the_same_area_conflicts(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    token = await _area_code(api, 10)
    async with api(*WORK, user_id=ids["maria"]) as client:
        first = await client.post(f"{BASE}/me/visits", json={"qrToken": token})
        second = await client.post(f"{BASE}/me/visits", json={"qrToken": token})
    assert first.status_code == 201
    assert second.status_code == 409


async def test_a_tampered_or_unsigned_code_is_refused(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    good = await _area_code(api, 10)
    code, _, signature = good.partition(".")
    other_area = _code(11).partition(".")[0]
    bad = [
        code,  # bare printed code, no signature
        f"{other_area}.{signature}",  # signature moved to another area
        f"{code}.{'0' * len(signature)}",
        f"{code}.{signature[:-1]}",
        "",
        "not-a-code",
    ]
    async with api(*WORK, user_id=ids["maria"]) as client:
        for token in bad:
            sent = await client.post(f"{BASE}/me/visits", json={"qrToken": token})
            assert sent.status_code == 422, token
        assert (await client.get(f"{BASE}/me/visits")).json() == []


async def test_an_area_outside_my_shifts_is_refused(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    tower = await _area_code(api, 20)  # Sam's zone, other contractor
    unrostered = await _area_code(api, 11)
    async with api(*WORK, user_id=ids["sam"]) as client:
        refused = await client.post(f"{BASE}/me/visits", json={"qrToken": unrostered})
        allowed = await client.post(f"{BASE}/me/visits", json={"qrToken": tower})
    async with api(*WORK, user_id=ids["maria"]) as client:
        cross = await client.post(f"{BASE}/me/visits", json={"qrToken": tower})
    assert allowed.status_code == 201
    assert refused.status_code == 403
    assert cross.status_code == 403


async def test_visits_belong_to_their_cleaner(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    token = await _area_code(api, 10)
    async with api(*WORK, user_id=ids["maria"]) as client:
        visit = (await client.post(f"{BASE}/me/visits", json={"qrToken": token})).json()
    async with api(*WORK, user_id=ids["sam"]) as client:
        steal = await client.post(f"{BASE}/me/visits/{visit['id']}/complete")
        listed = (await client.get(f"{BASE}/me/visits")).json()
    async with api(*WORK, user_id=ids["maria"]) as client:
        mine = (await client.get(f"{BASE}/me/visits")).json()
    assert steal.status_code == 404
    assert listed == []
    assert [row["id"] for row in mine] == [visit["id"]]


async def test_an_inactive_cleaner_cannot_record_visits(
    api: Callable[..., httpx.AsyncClient], accounts: Accounts
) -> None:
    ids = await _roster(api, accounts)
    token = await _area_code(api, 10)
    async with api(*MANAGER) as client:
        staff = (await client.get(f"{BASE}/staff")).json()
        row = next(s for s in staff["staff"] if s["userId"] == str(ids["maria"]))
        await client.patch(
            f"{BASE}/staff/{row['id']}",
            json={
                "contractorId": row["contractorId"],
                "role": row["role"],
                "badgeNo": row["badgeNo"],
                "active": False,
                "expectedRevision": row["revision"],
            },
        )
    async with api(*WORK, user_id=ids["maria"]) as client:
        assert (await client.get(f"{BASE}/me/shift-assignments")).status_code == 403
        sent = await client.post(f"{BASE}/me/visits", json={"qrToken": token})
    assert sent.status_code == 403


async def test_qr_codes_are_issued_only_for_areas_in_scope(
    api: Callable[..., httpx.AsyncClient],
) -> None:
    async with api("janitorial.view") as client:
        no_grant = await client.get(f"{BASE}/areas/10/qr")
        missing = await client.get(f"{BASE}/areas/99999/qr")
    async with api(*WORK) as client:
        cleaner = await client.get(f"{BASE}/areas/10/qr")
    async with api(*MANAGER) as client:
        issued = await client.get(f"{BASE}/areas/10/qr")
    assert no_grant.status_code == 403
    assert missing.status_code in {403, 404}
    assert cleaner.status_code == 403
    token = issued.json()["token"]
    assert issued.json()["path"] == f"/a/{token}"
    assert qr.verify_area(token) == issued.json()["areaCode"]


def test_qr_signature_binds_the_code_and_is_stable() -> None:
    token = qr.sign_area("GND-A0010")
    assert token == qr.sign_area("GND-A0010")
    assert qr.verify_area(token) == "GND-A0010"
    assert qr.verify_area(token.lower()) is None or token == token.lower()
    assert qr.verify_area("GND-A0011." + token.partition(".")[2]) is None
    assert qr.verify_area("GND-A0010") is None
    assert qr.verify_area("") is None
