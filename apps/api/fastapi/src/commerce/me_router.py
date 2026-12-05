"""Commerce self routes: /api/v1/commerce/me/... (ADR-0025 zone ``me``, ADR-0063).

Names no organisation: the signed-in person sees only their own memberships, so the
Shop Keeper business picker can offer them. Accepts an account session or a Shop
Keeper app session (``shopkeeper``); any other app's token is refused.
"""

import uuid
from dataclasses import dataclass
from typing import Annotated, Any

from fastapi import APIRouter, Depends
from fastapi.security import HTTPAuthorizationCredentials

from src.commerce import schemas, service
from src.commerce.constants import COMMERCE_APPS
from src.dependencies import SessionDep, TokenDep
from src.openapi_responses import AUTHENTICATED
from src.organisations.dependencies import resolve_org_caller
from src.organisations.models import MembershipRole

router = APIRouter(prefix="/commerce/me", tags=["commerce"])


@dataclass(frozen=True)
class ShopCaller:
    user_id: uuid.UUID
    #: ``shopkeeper`` or ``salesbus`` for an app session, ``None`` for an account session.
    app_key: str | None


async def _shop_caller(session: SessionDep, token: TokenDep) -> ShopCaller:
    credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)
    user, app_key = await resolve_org_caller(session, credentials, COMMERCE_APPS)
    return ShopCaller(user_id=user.id, app_key=app_key)


ShopCallerDep = Annotated[ShopCaller, Depends(_shop_caller)]


@router.get(
    "/organisations",
    response_model=list[schemas.CommerceMyOrganisation],
    status_code=200,
    summary="List the organisations I can use commerce in",
    description=(
        "The caller's own active memberships in active organisations entitled to "
        "commerce, with the caller's role, by name. A Shop Keeper session sees only "
        "organisations also entitled to Shop Keeper. Names no other person's "
        "organisation. Accepts an account session or a Shop Keeper app session."
    ),
    operation_id="commerceListMyOrganisations",
    responses=AUTHENTICATED,
)
async def list_my_organisations(*, session: SessionDep, caller: ShopCallerDep) -> Any:
    rows = await service.list_my_organisations(
        session, caller.user_id, app_key=caller.app_key
    )
    return [
        schemas.CommerceMyOrganisation(
            id=organisation.id,
            name=organisation.name,
            role=MembershipRole(role),
        )
        for organisation, role in rows
    ]
