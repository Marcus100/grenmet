"""``GET /hr/leave-requests/me``: own rows, optional organisation filter, department name."""

import uuid
from datetime import date, timedelta
from decimal import Decimal

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import User
from src.auth.utils import create_access_token
from src.hr.leave.models import LeaveRequest, LeaveType
from src.hr.models import Organisation, RequestStatus
from tests.factories import make_department, make_employee, make_user

URL = "/api/v1/hr/leave-requests/me"
OTHER_ORG = "org_my_leave_other"


def _headers(user: User) -> dict[str, str]:
    token = create_access_token(user.id, expires_delta=timedelta(minutes=5))
    return {"Authorization": f"Bearer {token}"}


def _leave(user: User, department_id: str, start: date) -> LeaveRequest:
    return LeaveRequest(
        user_id=user.id,
        department_id=department_id,
        leave_type=LeaveType.VACATION,
        start_date=start,
        end_date=start + timedelta(days=1),
        days_requested=Decimal("2.0"),
        status=RequestStatus.SUBMITTED,
    )


async def _gaa_user(db: AsyncSession):
    """A caller employed in GAA, plus a department in a second organisation.

    ``hr_employment_record.user_id`` is unique, so a person has one employment; the
    second organisation's department only appears on a leave request that predates
    a transfer, which is what the filter must exclude.
    """
    gaa_dept = await make_department(db, f"my-leave-gaa-{uuid.uuid4().hex[:6]}")
    db.add(Organisation(id=OTHER_ORG, code=OTHER_ORG, name="Other org"))
    await db.flush()
    other_dept = await make_department(
        db, f"my-leave-other-{uuid.uuid4().hex[:6]}", organisation_id=OTHER_ORG
    )
    user = await make_user(db)
    await make_employee(db, user=user, department_id=gaa_dept.id)
    return user, gaa_dept, other_dept


async def test_rows_carry_organisation_and_department_name(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user, gaa_dept, _ = await _gaa_user(db_async)
    db_async.add(_leave(user, gaa_dept.id, date(2026, 12, 1)))
    await db_async.commit()

    response = await async_client.get(URL, headers=_headers(user))

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["count"] == 1
    row = body["data"][0]
    assert row["organisation_id"] == "gaa"
    assert row["department_name"] == gaa_dept.name
    assert row["department_id"] == gaa_dept.id


async def test_organisation_filter_returns_only_that_organisation(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user, gaa_dept, other_dept = await _gaa_user(db_async)
    db_async.add_all(
        [
            _leave(user, gaa_dept.id, date(2026, 12, 1)),
            _leave(user, gaa_dept.id, date(2026, 12, 10)),
            _leave(user, other_dept.id, date(2026, 12, 20)),
        ]
    )
    await db_async.commit()
    headers = _headers(user)

    gaa = await async_client.get(
        URL, params={"organisation_id": "gaa"}, headers=headers
    )
    everything = await async_client.get(URL, headers=headers)

    assert gaa.status_code == 200, gaa.text
    assert gaa.json()["count"] == 2
    assert {row["organisation_id"] for row in gaa.json()["data"]} == {"gaa"}
    assert everything.json()["count"] == 3


async def test_other_organisation_is_404_even_with_requests_there(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user, _, other_dept = await _gaa_user(db_async)
    db_async.add(_leave(user, other_dept.id, date(2026, 12, 20)))
    await db_async.commit()

    response = await async_client.get(
        URL, params={"organisation_id": OTHER_ORG}, headers=_headers(user)
    )

    assert response.status_code == 404, response.text


async def test_filter_never_shows_another_persons_requests(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user, gaa_dept, _ = await _gaa_user(db_async)
    colleague = await make_user(db_async)
    await make_employee(db_async, user=colleague, department_id=gaa_dept.id)
    db_async.add(_leave(colleague, gaa_dept.id, date(2026, 12, 2)))
    await db_async.commit()

    response = await async_client.get(
        URL, params={"organisation_id": "gaa"}, headers=_headers(user)
    )

    assert response.status_code == 200, response.text
    assert response.json()["count"] == 0
    assert response.json()["data"] == []


async def test_organisation_without_live_employment_is_404_like_unknown(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user, _, _ = await _gaa_user(db_async)
    db_async.add(Organisation(id="org_my_leave_none", code="NONE", name="None org"))
    await db_async.commit()
    headers = _headers(user)

    no_employment = await async_client.get(
        URL, params={"organisation_id": "org_my_leave_none"}, headers=headers
    )
    unknown = await async_client.get(
        URL, params={"organisation_id": "no-such-org"}, headers=headers
    )

    assert no_employment.status_code == 404, no_employment.text
    assert unknown.status_code == 404, unknown.text
    assert no_employment.json() == unknown.json()
