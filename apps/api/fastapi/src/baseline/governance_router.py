"""GAA organisation and access reviews (workflow settings are HR's, #2873)."""

import uuid
from typing import Any

from fastapi import APIRouter

from src.auth import access
from src.baseline import organisation
from src.dependencies import (
    AdminUser,
    CurrentUser,
    OwnAccountAnyUser,
    SessionDep,
    TokenDep,
)
from src.models import ApiError

RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": ApiError, "description": "Authentication required"},
    403: {"model": ApiError, "description": "Insufficient access"},
    409: {"model": ApiError, "description": "Configuration conflict"},
}

# Two routers with the same tag: HR's workflow settings routes
# (``hr.workflow_setup``, src/hr/workflow/setup_router.py) mount between them, so
# the OpenAPI document keeps its path order (#2873).
router = APIRouter(tags=["governance"], responses=RESPONSES)


@router.get(
    "/auth/access/me",
    response_model=access.EffectiveAccess,
    status_code=200,
    summary="Read effective access",
    description="Read current role permissions. Superuser bypass is explicit; roles are evaluated using current assignment dates.",
)
async def read_effective_access(
    *, session: SessionDep, current_user: OwnAccountAnyUser
) -> access.EffectiveAccess:
    return await access.current(session, current_user)


@router.get(
    "/auth/access-reviews",
    response_model=access.AccessReviewData,
    status_code=200,
    summary="Review staff access",
    description="Administrators review assignments, permission bundles and historical decisions.",
)
async def read_access_reviews(
    *, session: SessionDep, current_user: AdminUser
) -> access.AccessReviewData:
    return await access.read_reviews(session, current_user)


@router.post(
    "/auth/access-reviews/{assignment_id}",
    response_model=access.ReviewPublic,
    status_code=201,
    responses={
        403: {
            "model": ApiError,
            "description": "Another administrator must review, or `step_up_required` for a revoke",
        }
    },
    summary="Record access review",
    description="Retain or revoke one assignment with a reason and immutable snapshot. Self-review is prohibited. Revoking needs a recent step-up (403 `step_up_required`; the GMS portal's own session is exempt until ADR-0070 step 6, but never for a console role); retaining does not.",
)
async def record_access_review(
    *,
    session: SessionDep,
    current_user: AdminUser,
    token: TokenDep,
    assignment_id: uuid.UUID,
    body: access.ReviewInput,
) -> access.ReviewPublic:
    return await access.review(session, current_user, assignment_id, body, token=token)


@router.get(
    "/hr/setup/organisation",
    response_model=organisation.OrganisationPreview,
    status_code=200,
    summary="Preview GAA organisation seed",
    description="Compare the May 2026 structure with existing data; never change staff or access.",
)
async def preview_organisation(
    *, session: SessionDep, current_user: AdminUser
) -> organisation.OrganisationPreview:
    return await organisation.preview(session, current_user)


@router.post(
    "/hr/setup/organisation",
    response_model=organisation.OrganisationPreview,
    status_code=200,
    summary="Seed missing GAA structure",
    description="Add missing departments, hierarchy and positions atomically. Preserve GMS staff, roster, grades and access.",
)
async def import_organisation(
    *, session: SessionDep, current_user: AdminUser
) -> organisation.OrganisationPreview:
    return await organisation.apply(session, current_user)


catalogue_router = APIRouter(tags=["governance"], responses=RESPONSES)


@catalogue_router.get(
    "/hr/organisation",
    response_model=organisation.OrganisationCatalogue,
    status_code=200,
    summary="Read GAA position catalogue",
    description="Authenticated reference catalogue of GAA departments and positions; no staff identities or grants.",
)
async def read_organisation_catalogue(
    *, current_user: CurrentUser
) -> organisation.OrganisationCatalogue:
    _ = current_user
    return organisation.CATALOGUE
