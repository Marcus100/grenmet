"""Routes that end a console role need console step-up (#3307, #3344)."""

import uuid
from datetime import timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import step_up
from src.auth.models import RoleAssignmentScope, User, UserRoleAssignment
from src.auth.utils import create_access_token
from src.baseline import service as baseline_service
from src.exceptions import AppException
from src.hr.models import Grade
from src.staff.models import StaffCredential
from src.staff.service import employment_for
from tests.factories import (
    assign_role,
    make_department,
    make_role_with_permission,
    make_user,
)

ADD = "/api/v1/hr/org/staff"
SETUP = "/api/v1/hr/setup/staff/{}"
FROM_DEPT, TO_DEPT = "dept_tsu_from", "dept_tsu_to"
FROM_GRADE, TO_GRADE = "GRADE_TSU_FROM", "GRADE_TSU_TO"


@pytest.fixture
def real_gate(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Replace the suite's open gate with one that refuses and records."""
    calls: list[str] = []

    async def refuse(*_args: object, **_kwargs: object) -> None:
        calls.append("step-up")
        raise AppException("Step-up required", 403)

    monkeypatch.setattr(step_up, "require_step_up_on_console", refuse)
    return calls


def _headers(user: User) -> dict[str, str]:
    token = create_access_token(user.id, expires_delta=timedelta(minutes=5))
    return {"Authorization": f"Bearer {token}"}


async def _person(db: AsyncSession, role_name: str) -> tuple[User, User, uuid.UUID]:
    """A superuser caller and a person in FROM_DEPT who holds ``role_name``."""
    for dept, grade in ((FROM_DEPT, FROM_GRADE), (TO_DEPT, TO_GRADE)):
        await make_department(db, dept)
        db.add(Grade(id=grade, department_id=dept, code=grade[-8:], label="O", rank=1))
    await db.commit()
    caller = await make_user(db, superuser=True)
    person = await make_user(db)
    from src.staff.models import EmploymentRecord

    db.add(
        EmploymentRecord(
            user_id=person.id, department_id=FROM_DEPT, organisation_id="gaa"
        )
    )
    role, _ = await make_role_with_permission(db, "profile.read", role_name=role_name)
    await assign_role(
        db,
        user=person,
        role=role,
        scope=RoleAssignmentScope.DEPARTMENT,
        organisation_id="gaa",
    )
    await db.commit()
    return caller, person, role.id


def _move() -> dict[str, object]:
    return {"department_id": TO_DEPT, "grade_id": TO_GRADE}


async def _still_in_old_department(db: AsyncSession, person_id: uuid.UUID) -> bool:
    db.expire_all()
    employment = await employment_for(db, person_id)
    return employment is not None and employment.department_id == FROM_DEPT


async def _live_assignments(db: AsyncSession, person_id: uuid.UUID) -> int:
    db.expire_all()
    rows = (
        await db.execute(
            UserRoleAssignment.__table__.select().where(
                UserRoleAssignment.user_id == person_id,
                UserRoleAssignment.effective_to.is_(None),
            )
        )
    ).all()
    return len(rows)


@pytest.mark.asyncio
async def test_add_staff_transfer_ending_a_console_role_needs_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid, email = person.id, person.email

    response = await async_client.post(
        ADD,
        json={"email": email, **_move()},
        headers=_headers(caller),
    )

    assert response.status_code == 403, response.text
    assert real_gate == ["step-up"]
    assert await _still_in_old_department(db_async, pid)
    assert await _live_assignments(db_async, pid) == 1


@pytest.mark.asyncio
async def test_setup_transfer_ending_a_console_role_needs_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id

    response = await async_client.put(
        SETUP.format(pid), json=_move(), headers=_headers(caller)
    )

    assert response.status_code == 403, response.text
    assert real_gate == ["step-up"]
    assert await _still_in_old_department(db_async, pid)
    assert await _live_assignments(db_async, pid) == 1


@pytest.mark.asyncio
async def test_transfer_ending_only_ordinary_roles_needs_no_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "tsu-ordinary")
    pid = person.id

    response = await async_client.put(
        SETUP.format(pid), json=_move(), headers=_headers(caller)
    )

    assert response.status_code == 200, response.text
    assert real_gate == []
    assert not await _still_in_old_department(db_async, pid)
    assert await _live_assignments(db_async, pid) == 0


@pytest.mark.asyncio
async def test_a_save_without_a_move_needs_no_step_up_even_with_a_console_role(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id

    response = await async_client.put(
        SETUP.format(pid),
        json={"department_id": FROM_DEPT, "grade_id": FROM_GRADE},
        headers=_headers(caller),
    )

    assert response.status_code == 200, response.text
    assert real_gate == []
    assert await _live_assignments(db_async, pid) == 1


EMPLOYMENT = "/api/v1/hr/employment/{}"
OFFBOARD = "/api/v1/hr/setup/staff/{}/offboard"


@pytest.fixture
def passing_gate(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """A gate that records and lets the request through (step-up passed)."""
    calls: list[str] = []

    async def accept(*_args: object, **_kwargs: object) -> None:
        calls.append("step-up")

    monkeypatch.setattr(step_up, "require_step_up_on_console", accept)
    return calls


@pytest.mark.asyncio
async def test_console_role_transfer_succeeds_once_step_up_passes(
    async_client: AsyncClient, db_async: AsyncSession, passing_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id

    response = await async_client.put(
        SETUP.format(pid), json=_move(), headers=_headers(caller)
    )

    assert response.status_code == 200, response.text
    assert passing_gate == ["step-up"]
    assert not await _still_in_old_department(db_async, pid)
    assert await _live_assignments(db_async, pid) == 0


@pytest.mark.asyncio
async def test_employment_transfer_ending_a_console_role_needs_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id

    response = await async_client.patch(
        EMPLOYMENT.format(pid),
        json={"employment": {"department_id": TO_DEPT}},
        headers=_headers(caller),
    )

    assert response.status_code == 403, response.text
    assert real_gate == ["step-up"]
    assert await _still_in_old_department(db_async, pid)
    assert await _live_assignments(db_async, pid) == 1


@pytest.mark.asyncio
async def test_employment_status_change_ending_a_console_role_needs_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id

    response = await async_client.patch(
        EMPLOYMENT.format(pid),
        json={"employment": {"status": "INACTIVE"}},
        headers=_headers(caller),
    )

    assert response.status_code == 403, response.text
    assert real_gate == ["step-up"]
    assert await _live_assignments(db_async, pid) == 1


@pytest.mark.asyncio
async def test_employment_transfer_succeeds_once_step_up_passes(
    async_client: AsyncClient, db_async: AsyncSession, passing_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id

    response = await async_client.patch(
        EMPLOYMENT.format(pid),
        json={"employment": {"department_id": TO_DEPT}},
        headers=_headers(caller),
    )

    assert response.status_code == 200, response.text
    assert passing_gate == ["step-up"]
    assert await _live_assignments(db_async, pid) == 0


@pytest.mark.asyncio
async def test_employment_change_ending_only_ordinary_roles_needs_no_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "tsu-ordinary")

    response = await async_client.patch(
        EMPLOYMENT.format(person.id),
        json={"employment": {"status": "INACTIVE"}},
        headers=_headers(caller),
    )

    assert response.status_code == 200, response.text
    assert real_gate == []


async def _credential(db: AsyncSession, person_id: uuid.UUID) -> None:
    db.add(
        StaffCredential(
            user_id=person_id,
            department_id=FROM_DEPT,
            grade_id=FROM_GRADE,
            number="TSU-1",
        )
    )
    await db.commit()


@pytest.mark.asyncio
async def test_offboarding_someone_with_a_console_role_needs_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id
    await _credential(db_async, pid)

    response = await async_client.post(OFFBOARD.format(pid), headers=_headers(caller))

    assert response.status_code == 403, response.text
    assert real_gate == ["step-up"]
    db_async.expire_all()
    reloaded = await db_async.get(User, pid)
    assert reloaded is not None and reloaded.is_active
    assert await _live_assignments(db_async, pid) == 1


@pytest.mark.asyncio
async def test_offboarding_succeeds_once_step_up_passes(
    async_client: AsyncClient, db_async: AsyncSession, passing_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "console-tsu")
    pid = person.id
    await _credential(db_async, pid)

    response = await async_client.post(OFFBOARD.format(pid), headers=_headers(caller))

    assert response.status_code == 200, response.text
    assert passing_gate == ["step-up"]
    db_async.expire_all()
    reloaded = await db_async.get(User, pid)
    assert reloaded is not None and not reloaded.is_active


@pytest.mark.asyncio
async def test_offboarding_someone_with_ordinary_roles_needs_no_step_up(
    async_client: AsyncClient, db_async: AsyncSession, real_gate: list[str]
) -> None:
    caller, person, _ = await _person(db_async, "tsu-ordinary")
    await _credential(db_async, person.id)

    response = await async_client.post(
        OFFBOARD.format(person.id), headers=_headers(caller)
    )

    assert response.status_code == 200, response.text
    assert real_gate == []


@pytest.mark.asyncio
async def test_a_console_role_granted_before_the_row_lock_is_still_caught(
    async_client: AsyncClient,
    db_async: AsyncSession,
    real_gate: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The ended roles are read under the user row lock, not before it: a console
    role that lands after the request started (here, between the lock and the
    organisation check) is seen by the step-up check."""
    caller, person, _ = await _person(db_async, "tsu-ordinary")
    pid = person.id
    console, _ = await make_role_with_permission(
        db_async, "profile.read", role_name="console-late"
    )
    original = baseline_service.require_setup_organisation

    async def grant_then_check(session: AsyncSession, *args: Any) -> None:
        session.add(
            UserRoleAssignment(
                organisation_id="gaa",
                user_id=pid,
                role_id=console.id,
                scope=RoleAssignmentScope.DEPARTMENT,
                department_id=FROM_DEPT,
            )
        )
        await session.flush()
        await original(session, *args)

    monkeypatch.setattr(
        baseline_service, "require_setup_organisation", grant_then_check
    )

    response = await async_client.put(
        SETUP.format(pid), json=_move(), headers=_headers(caller)
    )

    assert response.status_code == 403, response.text
    assert real_gate == ["step-up"]
    assert await _still_in_old_department(db_async, pid)
