"""The account's Events tickets on the Barrels ID page (#2873).

Moved from ``src/rewards/router.py``: it reads Events tickets, so Events owns
it and rewards (platform) imports no product. Same path, tag, operation id and
responses; mounted between ``rewards.rewards`` and ``rewards.programs`` so the
OpenAPI path order is unchanged.
"""

from typing import Any

from fastapi import APIRouter

from src.dependencies import OwnAccountAnyUser, SessionDep
from src.openapi_responses import AUTHENTICATED

from . import schemas as events_schemas
from . import service as events_service

router = APIRouter(prefix="/rewards", tags=["rewards"])


@router.get(
    "/me/tickets",
    response_model=list[events_schemas.TicketSummary],
    summary="My tickets (account page)",
    description=(
        "The account's Events tickets for the Barrels ID page, read-only. "
        "Manage tickets in Barrels Events."
    ),
    operation_id="rewardsListMyTickets",
    responses={**AUTHENTICATED},
)
async def list_my_tickets(
    *, session: SessionDep, current_user: OwnAccountAnyUser
) -> Any:
    return await events_service.my_tickets(session, current_user)
