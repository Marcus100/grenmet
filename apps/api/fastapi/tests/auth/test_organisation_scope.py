"""Organisation-scope checks in auth (#2873): moved from HR, same answers."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import organisation_scope
from src.auth.models import RoleAssignmentScope
from src.exceptions import AppException
from tests.factories import (
    assign_role,
    make_department,
    make_role_with_permission,
    make_user,
)

KEY = "notifications.settings.manage"


async def test_an_organisation_wide_grant_passes_and_a_department_grant_needs_its_department(
    db_async: AsyncSession,
) -> None:
    department = await make_department(db_async)
    role, _ = await make_role_with_permission(db_async, KEY)
    wide = await make_user(db_async)
    await assign_role(db_async, user=wide, role=role, scope=RoleAssignmentScope.ALL)
    local = await make_user(db_async)
    await assign_role(
        db_async,
        user=local,
        role=role,
        scope=RoleAssignmentScope.DEPARTMENT,
        department_id=department.id,
    )
    await db_async.commit()

    await organisation_scope.require_organisation_permission(db_async, wide, "gaa", KEY)
    await organisation_scope.require_organisation_permission(
        db_async, local, "gaa", KEY, department_id=department.id
    )
    with pytest.raises(AppException) as refused:
        await organisation_scope.require_organisation_permission(
            db_async, local, "gaa", KEY
        )
    assert refused.value.status_code == 403


async def test_resolve_organisation_uses_the_only_membership_and_refuses_others(
    db_async: AsyncSession,
) -> None:
    role, _ = await make_role_with_permission(db_async, KEY)
    member = await make_user(db_async)
    await assign_role(db_async, user=member, role=role, scope=RoleAssignmentScope.ALL)
    await db_async.commit()

    assert await organisation_scope.resolve_organisation(db_async, member) == "gaa"
    with pytest.raises(AppException) as refused:
        await organisation_scope.resolve_organisation(db_async, member, "elsewhere")
    assert refused.value.status_code == 403


async def test_a_person_with_no_organisation_must_choose(
    db_async: AsyncSession,
) -> None:
    stranger = await make_user(db_async)

    with pytest.raises(AppException) as refused:
        await organisation_scope.resolve_organisation(db_async, stranger)
    assert refused.value.status_code == 400


async def test_an_unknown_department_is_not_found(db_async: AsyncSession) -> None:
    with pytest.raises(AppException) as missing:
        await organisation_scope.department_for(db_async, "no-such-department")
    assert missing.value.status_code == 404
    assert missing.value.message == organisation_scope.DEPARTMENT_NOT_FOUND
