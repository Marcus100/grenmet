"""Organisation-scoped permission checks on role assignments (#2873).

Moved from ``src/hr/organisations.py`` so platform modules (auth, notifications)
check organisation scope without importing the HR product. They read only auth
role assignments and the staff directory. HR re-exports the names for its own
code and keeps its wider organisation list (``hr.organisations``), which also
counts the organisations of a person's HR documents and training records.
"""

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import RoleAssignmentScope, User, UserRoleAssignment
from src.exceptions import AppException, NotFoundError
from src.staff.models import Department, EmploymentRecord, Organisation

DEPARTMENT_NOT_FOUND = "Department not found"


async def active_assignments(
    session: AsyncSession, user_id: uuid.UUID
) -> list[UserRoleAssignment]:
    """The person's role assignments in effect now (``auth.policy``)."""
    from src.auth.policy import _active_assignments

    return await _active_assignments(session=session, user_id=user_id)


async def department_for(session: AsyncSession, department_id: str) -> Department:
    """The department, or 404 ``Department not found``."""
    department = await session.get(Department, department_id)
    if not department:
        raise NotFoundError(DEPARTMENT_NOT_FOUND)
    return department


async def require_organisation_permission(
    session: AsyncSession,
    actor: User,
    organisation_id: str,
    key: str,
    department_id: str | None = None,
) -> None:
    """403 unless an assignment in ``organisation_id`` grants ``key``.

    An organisation-wide assignment always counts; a department assignment
    counts only for ``department_id``. Superusers pass.
    """
    if actor.is_superuser:
        return
    roles = {
        role.id
        for role in actor.roles
        if any(p.key.lower() == key.lower() for p in role.permissions)
    }
    for assignment in await active_assignments(session, actor.id):
        if (
            assignment.organisation_id != organisation_id
            or assignment.role_id not in roles
        ):
            continue
        if assignment.scope == RoleAssignmentScope.ALL:
            return
        if (
            department_id
            and assignment.scope == RoleAssignmentScope.DEPARTMENT
            and assignment.department_id == department_id
        ):
            return
    raise AppException("Insufficient scope for this organisation", 403)


async def member_organisation_ids(session: AsyncSession, actor: User) -> set[str]:
    """Organisations the person has a role assignment or employment record in.

    Superusers get every organisation.
    """
    if actor.is_superuser:
        return set((await session.scalars(select(Organisation.id))).all())
    ids = {a.organisation_id for a in await active_assignments(session, actor.id)}
    employment = await session.scalar(
        select(EmploymentRecord.organisation_id).where(
            EmploymentRecord.user_id == actor.id
        )
    )
    if employment:
        ids.add(employment)
    return ids


async def resolve_organisation(
    session: AsyncSession, actor: User, organisation_id: str | None = None
) -> str:
    """The organisation a request acts in.

    A given id must be one of the person's organisations (else 403); with none
    given, the person must belong to exactly one (else 400).
    """
    choices = await member_organisation_ids(session, actor)
    if organisation_id is not None:
        if organisation_id not in choices:
            raise AppException("Organisation access denied", 403)
        return organisation_id
    if len(choices) != 1:
        raise AppException("Select an organisation; context is not unique", 400)
    return next(iter(choices))


async def permitted_departments(
    session: AsyncSession, actor: User, organisation_id: str, key: str
) -> set[str]:
    departments = set(
        (
            await session.execute(
                select(Department.id).where(
                    Department.organisation_id == organisation_id
                )
            )
        )
        .scalars()
        .all()
    )
    if actor.is_superuser:
        return departments
    roles = {
        r.id
        for r in actor.roles
        if any(p.key.lower() == key.lower() for p in r.permissions)
    }
    employment = await session.scalar(
        select(EmploymentRecord).where(
            EmploymentRecord.user_id == actor.id,
            EmploymentRecord.organisation_id == organisation_id,
        )
    )
    permitted: set[str] = set()
    for assignment in await active_assignments(session, actor.id):
        if (
            assignment.organisation_id != organisation_id
            or assignment.role_id not in roles
        ):
            continue
        if assignment.scope == RoleAssignmentScope.ALL:
            return departments
        if (
            assignment.scope == RoleAssignmentScope.DEPARTMENT
            and assignment.department_id
        ):
            permitted.add(assignment.department_id)
        elif assignment.scope == RoleAssignmentScope.SELF and employment:
            permitted.add(employment.department_id)
    return permitted & departments
