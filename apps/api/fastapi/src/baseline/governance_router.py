"""GAA organisation chart setup (access reviews are auth's, workflow settings HR's; #2873)."""

from typing import Any

from fastapi import APIRouter

from src.baseline import organisation
from src.dependencies import (
    AdminUser,
    CurrentUser,
    SessionDep,
)
from src.models import ApiError

RESPONSES: dict[int | str, dict[str, Any]] = {
    401: {"model": ApiError, "description": "Authentication required"},
    403: {"model": ApiError, "description": "Insufficient access"},
    409: {"model": ApiError, "description": "Configuration conflict"},
}

# Auth's access review routes (``auth.governance``, src/auth/routers/governance.py)
# mount just before these. Two routers with the same tag: HR's workflow settings routes
# (``hr.workflow_setup``, src/hr/workflow/setup_router.py) mount between them, so
# the OpenAPI document keeps its path order (#2873).
router = APIRouter(tags=["governance"], responses=RESPONSES)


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
