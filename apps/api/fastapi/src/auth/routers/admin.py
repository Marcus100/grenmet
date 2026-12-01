"""Admin-zone roles, role grants and people (ADR-0070 steps 1 and 6, issue #2274).

Legacy ``/auth/roles``, ``/auth/role-assignments`` and ``/auth/users`` stay as they
are. Role definitions and grants need a superuser with an authenticator
(``MfaAdminUser``); the people list admits ``user.read.all`` holders while the
``admin-console-roles`` flag is on and superusers only while it is off.
"""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Query, Response, status

from src.auth import admin_service, service
from src.auth.admin_schemas import (
    AdminPersonPublic,
    AdminRoleHolderGrant,
    AdminRolePublic,
    PersonStatus,
)
from src.auth.constants import ERROR_ROLE_ASSIGNMENT_NOT_FOUND, ERROR_ROLE_NOT_FOUND
from src.auth.schemas import (
    RoleCreate,
    RoleUpdate,
    UserRoleAssignmentCreate,
    UserRoleAssignmentPublic,
    UserRoleAssignmentsPublic,
)
from src.dependencies import AdminUser, CurrentUser, MfaAdminUser, SessionDep
from src.exceptions import NotFoundError
from src.models import ApiError
from src.openapi_responses import AUTHENTICATED
from src.pagination import PaginatedResponse, PaginationDep

router = APIRouter(prefix="/auth/admin", tags=["admin-roles"])

_NOT_SUPERUSER: dict[int | str, dict[str, Any]] = {
    status.HTTP_403_FORBIDDEN: {
        "model": ApiError,
        "description": "Not a superuser, or no authenticator enrolled",
    }
}


async def _assignment_public(
    session: SessionDep, assignment: Any
) -> UserRoleAssignmentPublic:
    from src.auth.policy import _active_assignments

    active = {
        a.id
        for a in await _active_assignments(session=session, user_id=assignment.user_id)
    }
    return UserRoleAssignmentPublic.model_validate(
        assignment, from_attributes=True
    ).model_copy(update={"is_effective": assignment.id in active})


# Roles ----------------------------------------------------------------------


@router.get(
    "/roles",
    response_model=PaginatedResponse[AdminRolePublic],
    summary="List role definitions",
    description="Every role with its permission keys and how many people hold it. Superusers only.",
    responses={**AUTHENTICATED, **_NOT_SUPERUSER},
)
async def admin_list_roles(
    session: SessionDep, _admin: AdminUser, pagination: PaginationDep
) -> Any:
    roles, count = await admin_service.list_roles(
        session, skip=pagination.skip, limit=pagination.limit
    )
    return PaginatedResponse(
        data=roles, count=count, page=pagination.page, size=pagination.size
    )


@router.get(
    "/roles/{role_id}",
    response_model=AdminRolePublic,
    summary="Get a role definition",
    description="One role with its permission keys and holder count. Superusers only.",
    responses={
        **AUTHENTICATED,
        **_NOT_SUPERUSER,
        status.HTTP_404_NOT_FOUND: {"model": ApiError, "description": "Role not found"},
    },
)
async def admin_read_role(
    session: SessionDep, _admin: AdminUser, role_id: uuid.UUID
) -> Any:
    return await admin_service.get_role(session, role_id)


# step-up: added with ADR-0070 step 2 (role definition writes below)
@router.post(
    "/roles",
    response_model=AdminRolePublic,
    status_code=status.HTTP_201_CREATED,
    summary="Create a role definition",
    description="Superuser with an authenticator only. Audited as role_create.",
    responses={**AUTHENTICATED, **_NOT_SUPERUSER},
)
async def admin_create_role(
    *, session: SessionDep, admin: MfaAdminUser, role_in: RoleCreate
) -> Any:
    role = await service.create_role(session=session, role_in=role_in)
    await admin_service.record_role_write(
        session, admin, action="role_create", role_id=role.id, name=role.name
    )
    return await admin_service.get_role(session, role.id)


# step-up: added with ADR-0070 step 2
@router.patch(
    "/roles/{role_id}",
    response_model=AdminRolePublic,
    summary="Update a role definition",
    description="Rename a role or change its description. Superuser with an authenticator only. Audited as role_update.",
    responses={
        **AUTHENTICATED,
        **_NOT_SUPERUSER,
        status.HTTP_404_NOT_FOUND: {"model": ApiError, "description": "Role not found"},
    },
)
async def admin_update_role(
    *,
    session: SessionDep,
    admin: MfaAdminUser,
    role_id: uuid.UUID,
    role_in: RoleUpdate,
) -> Any:
    role = await service.get_role(session=session, role_id=role_id)
    if role is None:
        raise NotFoundError(ERROR_ROLE_NOT_FOUND)
    role = await service.update_role(session=session, db_role=role, role_in=role_in)
    await admin_service.record_role_write(
        session, admin, action="role_update", role_id=role.id, name=role.name
    )
    return await admin_service.get_role(session, role.id)


# step-up: added with ADR-0070 step 2
@router.delete(
    "/roles/{role_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a role definition",
    description="Fails while anyone still holds the role. Superuser with an authenticator only. Audited as role_delete.",
    responses={
        **AUTHENTICATED,
        **_NOT_SUPERUSER,
        status.HTTP_400_BAD_REQUEST: {
            "model": ApiError,
            "description": "Role is still held",
        },
        status.HTTP_404_NOT_FOUND: {"model": ApiError, "description": "Role not found"},
    },
)
async def admin_delete_role(
    *, session: SessionDep, admin: MfaAdminUser, role_id: uuid.UUID
) -> Response:
    role = await service.get_role(session=session, role_id=role_id)
    if role is None:
        raise NotFoundError(ERROR_ROLE_NOT_FOUND)
    await admin_service.ensure_role_deletable(session, role_id)
    name = role.name
    await service.delete_role(session=session, db_role=role)
    await admin_service.record_role_write(
        session, admin, action="role_delete", role_id=role_id, name=name
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Role grants ------------------------------------------------------------------


@router.get(
    "/role-assignments",
    response_model=UserRoleAssignmentsPublic,
    summary="List role assignments of a person",
    description="Organisation role assignments held by one person, in every organisation. Superusers only.",
    responses={**AUTHENTICATED, **_NOT_SUPERUSER},
)
async def admin_list_role_assignments(
    session: SessionDep, _admin: AdminUser, user_id: uuid.UUID
) -> Any:
    assignments = await service.get_user_role_assignments(
        session=session, user_id=user_id
    )
    return UserRoleAssignmentsPublic(
        data=[await _assignment_public(session, a) for a in assignments],
        count=len(assignments),
    )


# step-up: added with ADR-0070 step 2
@router.post(
    "/role-assignments",
    response_model=UserRoleAssignmentPublic,
    status_code=status.HTTP_201_CREATED,
    summary="Grant an organisation role assignment",
    description="Grant a role in any organisation. Superuser with an authenticator only. Audited as role_grant.",
    responses={**AUTHENTICATED, **_NOT_SUPERUSER},
)
async def admin_grant_role_assignment(
    *,
    session: SessionDep,
    admin: MfaAdminUser,
    assignment_in: UserRoleAssignmentCreate,
) -> Any:
    assignment = await service.create_user_role_assignment(
        session=session, assignment_in=assignment_in, current_user=None
    )
    await admin_service.record_assignment_write(
        session,
        admin,
        action="role_grant",
        user_id=assignment.user_id,
        role_id=assignment.role_id,
        organisation_id=assignment.organisation_id,
    )
    return await _assignment_public(session, assignment)


# step-up: added with ADR-0070 step 2
@router.delete(
    "/role-assignments/{assignment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke an organisation role assignment",
    description="Revoke any assignment. Superuser with an authenticator only. Audited as role_revoke.",
    responses={
        **AUTHENTICATED,
        **_NOT_SUPERUSER,
        status.HTTP_404_NOT_FOUND: {
            "model": ApiError,
            "description": "Role assignment not found",
        },
    },
)
async def admin_revoke_role_assignment(
    *, session: SessionDep, admin: MfaAdminUser, assignment_id: uuid.UUID
) -> Response:
    assignment = await service.get_user_role_assignment(
        session=session, assignment_id=assignment_id
    )
    if assignment is None:
        raise NotFoundError(ERROR_ROLE_ASSIGNMENT_NOT_FOUND)
    user_id, role_id, org_id = (
        assignment.user_id,
        assignment.role_id,
        assignment.organisation_id,
    )
    await service.delete_user_role_assignment(session=session, db_assignment=assignment)
    await admin_service.record_assignment_write(
        session,
        admin,
        action="role_revoke",
        user_id=user_id,
        role_id=role_id,
        organisation_id=org_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# step-up: added with ADR-0070 step 2
@router.put(
    "/people/{user_id}/roles/{role_id}",
    response_model=AdminRoleHolderGrant,
    summary="Grant a role to a person without an organisation",
    description="Plain role link, the way console roles are granted (ADR-0070 section 1). Idempotent. Superuser with an authenticator only. Audited as role_grant.",
    responses={
        **AUTHENTICATED,
        **_NOT_SUPERUSER,
        status.HTTP_404_NOT_FOUND: {
            "model": ApiError,
            "description": "Person or role not found",
        },
    },
)
async def admin_grant_role_link(
    *,
    session: SessionDep,
    admin: MfaAdminUser,
    user_id: uuid.UUID,
    role_id: uuid.UUID,
) -> Any:
    await admin_service.grant_role_link(
        session, admin, user_id=user_id, role_id=role_id
    )
    return AdminRoleHolderGrant(user_id=user_id, role_id=role_id, granted=True)


# step-up: added with ADR-0070 step 2
@router.delete(
    "/people/{user_id}/roles/{role_id}",
    response_model=AdminRoleHolderGrant,
    summary="Revoke a plain role link from a person",
    description="Idempotent. Superuser with an authenticator only. Audited as role_revoke.",
    responses={
        **AUTHENTICATED,
        **_NOT_SUPERUSER,
        status.HTTP_404_NOT_FOUND: {
            "model": ApiError,
            "description": "Person or role not found",
        },
    },
)
async def admin_revoke_role_link(
    *,
    session: SessionDep,
    admin: MfaAdminUser,
    user_id: uuid.UUID,
    role_id: uuid.UUID,
) -> Any:
    await admin_service.revoke_role_link(
        session, admin, user_id=user_id, role_id=role_id
    )
    return AdminRoleHolderGrant(user_id=user_id, role_id=role_id, granted=False)


# People ---------------------------------------------------------------------


@router.get(
    "/people",
    response_model=PaginatedResponse[AdminPersonPublic],
    summary="List people across organisations",
    description=(
        "Every account with its organisations, roles and status, newest first. "
        "Search matches name, email and username; filter by status. Needs "
        "user.read.all while the admin-console-roles flag is on, a superuser while "
        "it is off. Returns no secrets. Every read is audited as people_read."
    ),
    responses={
        **AUTHENTICATED,
        status.HTTP_403_FORBIDDEN: {
            "model": ApiError,
            "description": "Not a superuser (flag off) or missing user.read.all (flag on)",
        },
    },
)
async def admin_list_people(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    pagination: PaginationDep,
    search: Annotated[str | None, Query(max_length=100)] = None,
    person_status: Annotated[PersonStatus | None, Query(alias="status")] = None,
) -> Any:
    await admin_service.require_people_reader(session, current_user)
    people, count = await admin_service.list_people(
        session,
        current_user,
        search=search,
        status=person_status,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return PaginatedResponse(
        data=people, count=count, page=pagination.page, size=pagination.size
    )
