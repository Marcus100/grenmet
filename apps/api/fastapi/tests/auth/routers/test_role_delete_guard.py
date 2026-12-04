"""Role delete refusals are the same on the legacy and the admin route (#2512).

The legacy ``DELETE /auth/roles/{id}`` must refuse a role that any plain
``user_role`` link still holds, and must give the same ended-assignment message as
the admin route when only inactive assignments remain. The guard lives in
``roles.delete_role``, so a direct service caller is refused too.
"""

import uuid

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import roles as roles_service
from src.auth.constants import ERROR_ROLE_IN_USE, ERROR_ROLE_ONLY_INACTIVE_ASSIGNMENTS
from src.auth.models import Role, UserRoleAssignment, UserRoleLink
from src.auth.permissions import seed_permissions_and_roles_async
from src.exceptions import AppException
from src.hr.models import Organisation
from tests.factories import make_user

pytestmark = pytest.mark.mfa_step_up_gate

LEGACY = "/api/v1/auth/roles"
ADMIN = "/api/v1/auth/admin/roles"


@pytest.fixture(autouse=True)
async def _seeded(db_async: AsyncSession) -> None:
    await seed_permissions_and_roles_async(db_async)


async def _new_role(db_async: AsyncSession) -> uuid.UUID:
    role = Role(name=f"guard-{uuid.uuid4().hex[:8]}", description="x")
    db_async.add(role)
    await db_async.commit()
    return role.id


async def _new_org(db_async: AsyncSession) -> Organisation:
    suffix = uuid.uuid4().hex[:10]
    org = Organisation(id=f"org-{suffix}", code=f"code-{suffix}", name=f"Org {suffix}")
    db_async.add(org)
    await db_async.commit()
    return org


async def _role_exists(db_async: AsyncSession, role_id: uuid.UUID) -> bool:
    db_async.expire_all()
    return (
        await db_async.scalar(select(Role.id).where(Role.id == role_id))
    ) is not None


async def _link_count(db_async: AsyncSession, role_id: uuid.UUID) -> int:
    db_async.expire_all()
    return (
        await db_async.scalar(
            select(func.count())
            .select_from(UserRoleLink)
            .where(UserRoleLink.role_id == role_id)
        )
        or 0
    )


async def _assignment_count(db_async: AsyncSession, role_id: uuid.UUID) -> int:
    db_async.expire_all()
    return (
        await db_async.scalar(
            select(func.count())
            .select_from(UserRoleAssignment)
            .where(UserRoleAssignment.role_id == role_id)
        )
        or 0
    )


async def test_plain_link_blocks_both_routes(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    _, headers = await mfa_admin()
    holder = await make_user(db_async)
    role_id = await _new_role(db_async)
    db_async.add(UserRoleLink(user_id=holder.id, role_id=role_id))
    await db_async.commit()

    legacy = await async_client.delete(f"{LEGACY}/{role_id}", headers=headers)
    assert legacy.status_code == 400, legacy.text
    assert legacy.json()["detail"] == ERROR_ROLE_IN_USE

    admin = await async_client.delete(f"{ADMIN}/{role_id}", headers=headers)
    assert admin.status_code == 400, admin.text
    assert admin.json()["detail"] == ERROR_ROLE_IN_USE

    assert await _role_exists(db_async, role_id)
    assert await _link_count(db_async, role_id) == 1


async def test_inactive_assignments_give_same_refusal_on_both_routes(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    _, headers = await mfa_admin()
    other = await make_user(db_async)
    other.is_active = False
    org = await _new_org(db_async)
    role_id = await _new_role(db_async)
    db_async.add(
        UserRoleAssignment(user_id=other.id, role_id=role_id, organisation_id=org.id)
    )
    await db_async.commit()

    legacy = await async_client.delete(f"{LEGACY}/{role_id}", headers=headers)
    assert legacy.status_code == 400, legacy.text
    assert legacy.json()["detail"] == ERROR_ROLE_ONLY_INACTIVE_ASSIGNMENTS

    admin = await async_client.delete(f"{ADMIN}/{role_id}", headers=headers)
    assert admin.status_code == 400, admin.text
    assert admin.json()["detail"] == ERROR_ROLE_ONLY_INACTIVE_ASSIGNMENTS

    assert await _role_exists(db_async, role_id)
    assert await _assignment_count(db_async, role_id) == 1


async def test_service_delete_refuses_plain_link(db_async: AsyncSession) -> None:
    holder = await make_user(db_async)
    role_id = await _new_role(db_async)
    db_async.add(UserRoleLink(user_id=holder.id, role_id=role_id))
    await db_async.commit()
    role = await db_async.get(Role, role_id)

    with pytest.raises(AppException) as refused:
        await roles_service.delete_role(session=db_async, db_role=role)

    assert refused.value.status_code == 400
    assert refused.value.message == ERROR_ROLE_IN_USE
    assert await _role_exists(db_async, role_id)
    assert await _link_count(db_async, role_id) == 1


async def test_unused_role_still_deletes_through_legacy_route(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    _, headers = await mfa_admin()
    role_id = await _new_role(db_async)

    deleted = await async_client.delete(f"{LEGACY}/{role_id}", headers=headers)
    assert deleted.status_code == 204, deleted.text
    assert not await _role_exists(db_async, role_id)
