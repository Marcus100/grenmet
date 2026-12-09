"""Add staff: find or create the account, save the department, grant roles, approve.

One action for what used to take three screens (employment, roles, approval), in
one transaction (#3237). Each step reuses its existing service; the caller must hold
the permissions of all three steps, and any role they cannot grant refuses the whole
action. Idempotent: a re-run updates the department and adds missing roles, and
never duplicates or re-emails when nothing changed.
"""

import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import SetupAudit
from src.audit.service import set_actor
from src.auth import account_notices, app_service, assignments
from src.auth.delegation import DEPARTMENT_AUTHORITY_ROLES
from src.auth.models import Role, RoleAssignmentScope, User, UserRoleAssignment
from src.auth.organisation_scope import (
    DEPARTMENT_NOT_FOUND,
    require_organisation_permission,
)
from src.auth.policy import STAFF_ROLE, require_permission
from src.auth.schemas import UserRoleAssignmentCreate
from src.baseline import service
from src.baseline.schemas import StaffAddInput, StaffAddResult, StaffInput
from src.exceptions import AppException, NotFoundError
from src.staff.models import Department
from src.staff.service import employment_for

#: The permission of each old step. Reused, never added to: employment write
#: (Users, "Assign to department"), role grant (Users, roles) and staff approval.
REQUIRED_KEYS = ("hr.employment.manage", "user.manage", service.HR_SETUP_KEY)


async def require_add_staff_permissions(
    session: AsyncSession, actor: User, organisation_id: str, department_id: str
) -> None:
    for key in REQUIRED_KEYS:
        require_permission(current_user=actor, permission_key=key)
    await service.require_setup_organisation(session, actor, organisation_id)
    for key in REQUIRED_KEYS[:2]:
        await require_organisation_permission(
            session, actor, organisation_id, key, department_id
        )


async def _roles(session: AsyncSession, role_ids: list[uuid.UUID]) -> list[Role]:
    unique = list(dict.fromkeys(role_ids))
    found = {
        role.id: role
        for role in (await session.scalars(select(Role).where(Role.id.in_(unique))))
    }
    if len(found) != len(unique):
        raise AppException("Role not found", 404)
    return [found[role_id] for role_id in unique]


async def _find_or_create(
    session: AsyncSession, actor: User, body: StaffAddInput
) -> tuple[User, bool]:
    email = str(body.email).strip().lower()
    user = (
        await session.scalars(
            select(User)
            .where(func.lower(User.email) == email.lower())
            .with_for_update()
        )
    ).first()
    if user is None:
        user = await app_service._create_member(
            session, email=email, first_name=body.first_name, last_name=body.last_name
        )
        return user, True
    if user.is_superuser or not user.is_active:
        raise AppException(
            "This account cannot be added as staff here: it is a platform or inactive account",
            409,
        )
    if (
        not actor.is_superuser
        and user.staff_access_requested_at is None
        and await service.staff_organisation_id(session, user.id) is None
    ):
        # Another organisation's administrator must not pull an ordinary
        # Barrels account into their organisation by email.
        raise AppException(
            "This person already has a Barrels account. Ask them to request "
            "staff access, then approve them here.",
            409,
        )
    return user, False


async def add_staff(
    session: AsyncSession, actor: User, body: StaffAddInput
) -> StaffAddResult:
    department = await session.get(Department, body.department_id)
    # A missing department and one in another organisation answer the same.
    if department is None or (
        not actor.is_superuser
        and department.organisation_id
        not in await service.setup_organisation_ids(session, actor)
    ):
        raise NotFoundError(DEPARTMENT_NOT_FOUND)
    organisation_id = department.organisation_id
    if body.organisation_id is not None and body.organisation_id != organisation_id:
        raise AppException("Department is outside the selected organisation", 400)
    await require_add_staff_permissions(session, actor, organisation_id, department.id)
    roles = [
        role
        for role in await _roles(session, body.role_ids)
        if role.name != STAFF_ROLE  # approval grants the ordinary staff role
    ]
    try:
        result = await _add(session, actor, body, department.name, roles)
        await session.commit()
    except IntegrityError as error:
        await session.rollback()
        raise AppException(
            "This person was added by someone else; retry", 409
        ) from error
    except BaseException:
        await session.rollback()
        raise
    return result


async def _add(
    session: AsyncSession,
    actor: User,
    body: StaffAddInput,
    department_name: str,
    roles: list[Role],
) -> StaffAddResult:
    user, created = await _find_or_create(session, actor, body)
    before = await employment_for(session, user.id)
    changed = created or before is None or before.department_id != body.department_id
    await service.save_staff(
        session,
        actor,
        user.id,
        StaffInput(department_id=body.department_id, grade_id=body.grade_id),
        commit=False,
        claim_unassigned=True,
    )
    approved = False
    if user.registration_pending:
        await service.approve_registration(session, actor, user.id, commit=False)
        approved = changed = True
    employment = await employment_for(session, user.id)
    assert employment is not None  # save_staff just wrote it
    granted: list[str] = []
    held: list[str] = []
    for role in roles:
        department_scoped = role.name in DEPARTMENT_AUTHORITY_ROLES
        scope = (
            RoleAssignmentScope.DEPARTMENT
            if department_scoped
            else RoleAssignmentScope.SELF
        )
        existing = await session.scalar(
            select(UserRoleAssignment.id).where(
                UserRoleAssignment.user_id == user.id,
                UserRoleAssignment.role_id == role.id,
                UserRoleAssignment.organisation_id == employment.organisation_id,
                UserRoleAssignment.scope == scope,
                UserRoleAssignment.department_id
                == (body.department_id if department_scoped else None),
            )
        )
        if existing is not None:
            held.append(role.name)
            continue
        await assignments.create_user_role_assignment(
            session=session,
            assignment_in=UserRoleAssignmentCreate(
                user_id=user.id,
                role_id=role.id,
                scope=scope,
                department_id=body.department_id if department_scoped else None,
                organisation_id=employment.organisation_id,
            ),
            current_user=actor,
            commit=False,
        )
        granted.append(role.name)
        changed = True
    set_actor(session, actor.id)
    session.add(
        SetupAudit(
            actor_id=actor.id,
            subject_id=user.id,
            action="staff.added",
            details={
                "department_id": body.department_id,
                "grade_id": body.grade_id,
                "account_created": created,
                "approved": approved,
                "roles_granted": granted,
                "roles_already_held": held,
            },
        )
    )
    if changed:
        account_notices.notify_staff_added(
            session,
            email=user.email,
            department=department_name,
            roles=tuple(granted),
        )
    done = ["account created" if created else "account found"]
    done.append(f"placed in {department_name}")
    if approved:
        done.append("approved")
    if granted:
        done.append("roles granted: " + ", ".join(granted))
    return StaffAddResult(
        user_id=user.id,
        email=user.email,
        account_created=created,
        approved=approved,
        department_id=body.department_id,
        grade_id=body.grade_id,
        roles_granted=granted,
        roles_already_held=held,
        email_sent=changed,
        message=", ".join(done).capitalize() + ".",
    )
