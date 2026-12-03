"""Role management endpoints.

Role definitions require superuser privileges; managers may list ordinary roles.
"""

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, status

from src.auth import service, step_up
from src.auth.constants import ERROR_ROLE_IN_USE, ERROR_ROLE_NOT_FOUND
from src.auth.dependencies import get_current_active_superuser
from src.auth.schemas import RoleCreate, RolePublic, RoleUpdate
from src.dependencies import (
    CurrentUser,
    SessionDep,
    StepUpTokenDep,
    get_current_user_manager,
    require_console_step_up,
)
from src.exceptions import AppException, NotFoundError
from src.models import ApiError
from src.openapi_responses import AUTHENTICATED
from src.pagination import PaginatedResponse, PaginationParams, get_pagination_params

router = APIRouter(
    prefix="/auth/roles",
    tags=["roles"],
)


@router.get(
    "",
    dependencies=[Depends(get_current_user_manager)],
    response_model=PaginatedResponse[RolePublic],
    summary="List roles",
    description="Superusers list all role definitions. Scoped user managers list only ordinary roles eligible for bounded delegation.",
    responses={**AUTHENTICATED, status.HTTP_200_OK: {"description": "Roles returned"}},
)
async def read_roles(
    session: SessionDep,
    current_user: CurrentUser,
    pagination: Annotated[PaginationParams, Depends(get_pagination_params)],
) -> Any:
    roles, count = await service.get_roles_with_count(
        session=session,
        skip=pagination.skip,
        limit=pagination.limit,
        current_user=current_user,
    )
    return PaginatedResponse(
        data=[RolePublic.model_validate(role, from_attributes=True) for role in roles],
        count=count,
        page=pagination.page,
        size=pagination.size,
    )


@router.get(
    "/{role_id}",
    dependencies=[Depends(get_current_active_superuser)],
    response_model=RolePublic,
    summary="Get role by ID",
    description="Return a role by ID (superuser only).",
    responses={
        status.HTTP_200_OK: {"description": "Role returned"},
        status.HTTP_404_NOT_FOUND: {"model": ApiError, "description": "Role not found"},
    },
)
async def read_role(session: SessionDep, role_id: uuid.UUID) -> Any:
    role = await service.get_role(session=session, role_id=role_id)
    if not role:
        raise NotFoundError(ERROR_ROLE_NOT_FOUND)
    return role


@router.post(
    "",
    dependencies=[
        Depends(get_current_active_superuser),
        Depends(require_console_step_up),
    ],
    response_model=RolePublic,
    status_code=status.HTTP_201_CREATED,
    summary="Create role",
    description="Create a role (superuser only; the admin console also needs a recent step-up).",
    responses={
        **AUTHENTICATED,
        status.HTTP_201_CREATED: {"description": "Role created"},
    },
)
async def create_role(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    token: StepUpTokenDep,
    role_in: RoleCreate,
) -> Any:
    await step_up.require_step_up_for_console_roles(
        session, current_user, token, role_names=[role_in.name]
    )
    return await service.create_role(session=session, role_in=role_in)


@router.patch(
    "/{role_id}",
    dependencies=[
        Depends(get_current_active_superuser),
        Depends(require_console_step_up),
    ],
    response_model=RolePublic,
    summary="Update role",
    description="Update a role's name or description (superuser only; the admin console also needs a recent step-up).",
    responses={
        status.HTTP_200_OK: {"description": "Role updated"},
        status.HTTP_404_NOT_FOUND: {"model": ApiError, "description": "Role not found"},
    },
)
async def update_role(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    token: StepUpTokenDep,
    role_id: uuid.UUID,
    role_in: RoleUpdate,
) -> Any:
    await step_up.require_step_up_for_console_roles(
        session,
        current_user,
        token,
        role_ids=[role_id],
        role_names=[role_in.name],
    )
    role = await service.get_role(session=session, role_id=role_id)
    if not role:
        raise NotFoundError(ERROR_ROLE_NOT_FOUND)
    return await service.update_role(session=session, db_role=role, role_in=role_in)


@router.delete(
    "/{role_id}",
    dependencies=[
        Depends(get_current_active_superuser),
        Depends(require_console_step_up),
    ],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete role",
    description="Delete a role (superuser only; the admin console also needs a recent step-up). Fails while any user still holds the role.",
    responses={
        status.HTTP_204_NO_CONTENT: {"description": "Role deleted"},
        status.HTTP_400_BAD_REQUEST: {
            "model": ApiError,
            "description": "Role is still assigned",
        },
        status.HTTP_404_NOT_FOUND: {"model": ApiError, "description": "Role not found"},
    },
)
async def delete_role(
    *,
    session: SessionDep,
    current_user: CurrentUser,
    token: StepUpTokenDep,
    role_id: uuid.UUID,
) -> None:
    await step_up.require_step_up_for_console_roles(
        session, current_user, token, role_ids=[role_id]
    )
    role = await service.get_role(session=session, role_id=role_id)
    if not role:
        raise NotFoundError(ERROR_ROLE_NOT_FOUND)
    assignment_count = await service.count_role_assignments_for_role(
        session=session, role_id=role_id
    )
    if assignment_count > 0:
        raise AppException(ERROR_ROLE_IN_USE, 400)
    await service.delete_role(session=session, db_role=role)
