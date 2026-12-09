"""Add staff: one action for account, department, approval and roles (#3237)."""

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import SetupAudit
from src.auth.models import Role, RoleAssignmentScope, User, UserRoleAssignment
from src.auth.utils import create_access_token
from src.hr.models import Grade
from src.notifications.models import OutboundEmail
from src.staff.models import EmploymentRecord
from tests.factories import (
    assign_role,
    make_department,
    make_role_with_permission,
    make_user,
)

URL = "/api/v1/hr/org/staff"
DEPT = "dept_add_staff"
GRADE = "GRADE_ADD_STAFF"
ALL_KEYS = ("hr.employment.manage", "user.manage", "hr.setup.manage")


def _headers(user: User) -> dict[str, str]:
    token = create_access_token(user.id, expires_delta=timedelta(minutes=5))
    return {"Authorization": f"Bearer {token}"}


async def _seed(db: AsyncSession) -> None:
    await make_department(db, DEPT)
    if not await db.get(Grade, GRADE):
        db.add(Grade(id=GRADE, department_id=DEPT, code="AS", label="Officer", rank=1))
    if not await db.scalar(select(Role).where(Role.name == "staff")):
        await make_role_with_permission(db, "profile.read", role_name="staff")
    await db.commit()


async def _admin(db: AsyncSession, *keys: str) -> User:
    admin = await make_user(db)
    role, _ = await make_role_with_permission(db, *keys)
    await assign_role(
        db, user=admin, role=role, scope=RoleAssignmentScope.ALL, organisation_id="gaa"
    )
    return admin


def _body(email: str, **extra: object) -> dict[str, object]:
    return {"email": email, "department_id": DEPT, "grade_id": GRADE, **extra}


async def _emails(db: AsyncSession, email: str) -> int:
    return (
        await db.scalar(
            select(func.count())
            .select_from(OutboundEmail)
            .where(OutboundEmail.to_email == email)
        )
    ) or 0


@pytest.mark.asyncio
async def test_creates_a_new_account_in_one_step(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _admin(db_async, *ALL_KEYS)

    response = await async_client.post(
        URL, json=_body("New.Person@example.com"), headers=_headers(admin)
    )

    assert response.status_code == 200, response.text
    data = response.json()
    assert data["account_created"] and data["approved"] and data["email_sent"]
    user = await db_async.scalar(
        select(User).where(func.lower(User.email) == "new.person@example.com")
    )
    assert user is not None
    await db_async.refresh(user)
    assert user.registration_pending is False
    employment = await db_async.scalar(
        select(EmploymentRecord).where(EmploymentRecord.user_id == user.id)
    )
    assert employment and employment.department_id == DEPT
    assert await _emails(db_async, user.email) == 1


@pytest.mark.asyncio
async def test_links_an_existing_account_and_approves_a_pending_one(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _admin(db_async, *ALL_KEYS)
    pending = await make_user(db_async)
    pending.registration_pending = True
    db_async.add(pending)
    await db_async.commit()

    response = await async_client.post(
        URL, json=_body(pending.email), headers=_headers(admin)
    )

    assert response.status_code == 200, response.text
    data = response.json()
    assert data["user_id"] == str(pending.id)
    assert data["account_created"] is False and data["approved"] is True
    await db_async.refresh(pending)
    assert pending.registration_pending is False


@pytest.mark.asyncio
async def test_rerun_is_idempotent_and_sends_no_second_email(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _admin(db_async, *ALL_KEYS)
    first = await async_client.post(
        URL, json=_body("again@example.com"), headers=_headers(admin)
    )
    second = await async_client.post(
        URL, json=_body("again@example.com"), headers=_headers(admin)
    )

    assert first.status_code == second.status_code == 200
    assert second.json()["user_id"] == first.json()["user_id"]
    assert second.json()["email_sent"] is False
    assert await _emails(db_async, "again@example.com") == 1
    users = await db_async.scalar(
        select(func.count()).select_from(User).where(User.email == "again@example.com")
    )
    records = await db_async.scalar(
        select(func.count())
        .select_from(EmploymentRecord)
        .where(EmploymentRecord.user_id == first.json()["user_id"])
    )
    assert users == 1 and records == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("missing", ALL_KEYS)
async def test_refuses_without_any_one_of_the_three_permissions(
    async_client: AsyncClient, db_async: AsyncSession, missing: str
) -> None:
    await _seed(db_async)
    admin = await _admin(db_async, *(key for key in ALL_KEYS if key != missing))

    response = await async_client.post(
        URL,
        json=_body(f"{missing.replace('.', '-')}@example.com"),
        headers=_headers(admin),
    )

    assert response.status_code in (403, 404)
    assert (
        await db_async.scalar(
            select(func.count())
            .select_from(User)
            .where(User.email == f"{missing.replace('.', '-')}@example.com")
        )
        == 0
    )


@pytest.mark.asyncio
async def test_refuses_a_role_the_caller_cannot_grant_and_saves_nothing(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _admin(db_async, *ALL_KEYS)
    manager, _ = await make_role_with_permission(
        db_async, "roster.view", role_name="department-manager"
    )

    response = await async_client.post(
        URL,
        json=_body("norole@example.com", role_ids=[str(manager.id)]),
        headers=_headers(admin),
    )

    assert response.status_code == 403
    assert (
        await db_async.scalar(
            select(func.count())
            .select_from(User)
            .where(User.email == "norole@example.com")
        )
        == 0
    )
    assert await _emails(db_async, "norole@example.com") == 0


@pytest.mark.asyncio
async def test_superuser_grants_a_role_to_a_verified_account_and_audits(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:

    await _seed(db_async)
    superuser = await make_user(db_async, superuser=True)
    target = await make_user(db_async)
    db_async.add(target)
    extra, _ = await make_role_with_permission(db_async, "roster.view")
    await db_async.commit()

    response = await async_client.post(
        URL,
        json=_body(target.email, role_ids=[str(extra.id)]),
        headers=_headers(superuser),
    )

    assert response.status_code == 200, response.text
    assert response.json()["roles_granted"] == [extra.name]
    assigned = await db_async.scalar(
        select(UserRoleAssignment.id).where(
            UserRoleAssignment.user_id == target.id,
            UserRoleAssignment.role_id == extra.id,
        )
    )
    assert assigned is not None
    audit = await db_async.scalar(
        select(SetupAudit).where(
            SetupAudit.subject_id == target.id, SetupAudit.action == "staff.added"
        )
    )
    assert audit is not None and audit.actor_id == superuser.id

    again = await async_client.post(
        URL,
        json=_body(target.email, role_ids=[str(extra.id)]),
        headers=_headers(superuser),
    )
    assert again.json()["roles_granted"] == []
    assert again.json()["roles_already_held"] == [extra.name]


@pytest.mark.asyncio
async def test_unverified_new_account_cannot_take_a_non_staff_role(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    superuser = await make_user(db_async, superuser=True)
    extra, _ = await make_role_with_permission(db_async, "roster.view")

    response = await async_client.post(
        URL,
        json=_body("unverified@example.com", role_ids=[str(extra.id)]),
        headers=_headers(superuser),
    )

    assert response.status_code == 403
    assert "email_verification_required" in response.text
    assert (
        await db_async.scalar(
            select(func.count())
            .select_from(User)
            .where(User.email == "unverified@example.com")
        )
        == 0
    )


@pytest.mark.asyncio
async def test_refuses_a_superuser_account(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _admin(db_async, *ALL_KEYS)
    owner = await make_user(db_async, superuser=True)

    response = await async_client.post(
        URL, json=_body(owner.email), headers=_headers(admin)
    )

    assert response.status_code == 409
