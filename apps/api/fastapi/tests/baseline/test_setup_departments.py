"""``GET /hr/setup/departments``: department names for HR setup admins only.

Gated by ``hr.setup.manage`` per organisation (``require_setup_organisation``), the
same rule as ``/hr/setup/grades``. Another organisation gets the same 404 as an
unknown one.
"""

from datetime import timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import RoleAssignmentScope, User
from src.auth.utils import create_access_token
from src.hr.models import Organisation
from tests.factories import (
    assign_role,
    make_department,
    make_role_with_permission,
    make_user,
)

KEY = "hr.setup.manage"
OWN_ORG = "gaa"
FOREIGN_ORG = "org_setup_depts_foreign"
OWN_DEPT = "dept_setup_depts_own"
FOREIGN_DEPT = "dept_setup_depts_foreign"
URL = "/api/v1/hr/setup/departments"


def _headers(user: User) -> dict[str, str]:
    token = create_access_token(user.id, expires_delta=timedelta(minutes=5))
    return {"Authorization": f"Bearer {token}"}


async def _seed(db: AsyncSession) -> None:
    if not await db.get(Organisation, FOREIGN_ORG):
        db.add(Organisation(id=FOREIGN_ORG, code=FOREIGN_ORG, name="Foreign"))
        await db.flush()
    await make_department(db, OWN_DEPT, organisation_id=OWN_ORG)
    await make_department(db, FOREIGN_DEPT, organisation_id=FOREIGN_ORG)
    await db.commit()


async def _setup_admin(db: AsyncSession, organisation_id: str = OWN_ORG) -> User:
    admin = await make_user(db)
    role, _ = await make_role_with_permission(db, KEY)
    await assign_role(
        db,
        user=admin,
        role=role,
        scope=RoleAssignmentScope.ALL,
        organisation_id=organisation_id,
    )
    return admin


@pytest.mark.asyncio
async def test_own_organisation_admin_reads_department_names(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _setup_admin(db_async)

    response = await async_client.get(
        URL, params={"organisation_id": OWN_ORG}, headers=_headers(admin)
    )

    assert response.status_code == 200, response.text
    rows = response.json()
    by_id = {row["id"]: row for row in rows}
    assert by_id[OWN_DEPT]["name"]
    assert by_id[OWN_DEPT]["organisation_id"] == OWN_ORG
    assert FOREIGN_DEPT not in by_id


@pytest.mark.asyncio
async def test_admin_refused_other_organisation_departments(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _setup_admin(db_async)

    response = await async_client.get(
        URL, params={"organisation_id": FOREIGN_ORG}, headers=_headers(admin)
    )

    assert response.status_code == 404


@pytest.mark.asyncio
async def test_admin_must_name_an_organisation(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    admin = await _setup_admin(db_async)

    response = await async_client.get(URL, headers=_headers(admin))

    assert response.status_code == 403


@pytest.mark.asyncio
async def test_without_setup_key_is_refused(
    async_client: AsyncClient, db_async: AsyncSession
) -> None:
    await _seed(db_async)
    plain = await make_user(db_async)

    response = await async_client.get(
        URL, params={"organisation_id": OWN_ORG}, headers=_headers(plain)
    )

    assert response.status_code == 403
