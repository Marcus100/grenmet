"""HR setup routes for leave balances (moved from ``src/baseline/router.py``, #2873).

Same prefix, tag, error responses, paths and operation names as before, so
the API contract is unchanged; mounted between ``baseline.staff_setup`` and
``baseline.organisation_setup`` so the OpenAPI path order is unchanged too.
"""

import uuid

from fastapi import APIRouter

from src.baseline.dependencies import HrSetupUser
from src.baseline.router import RESPONSES
from src.dependencies import SessionDep
from src.hr.leave import opening_balances
from src.hr.leave.opening_balance_schemas import (
    BalanceImportRequest,
    BalanceImportResult,
    BalanceInput,
)
from src.models import Message

router = APIRouter(prefix="/hr", tags=["staff-setup"], responses=RESPONSES)


@router.post(
    "/setup/staff/{user_id}/balance",
    response_model=Message,
    summary="Record an audited leave balance adjustment",
    status_code=200,
    description="Record an audited leave balance adjustment. Needs hr.setup.manage for the organisation; superusers may act for any organisation.",
)
async def update_staff_balance(
    *,
    session: SessionDep,
    current_user: HrSetupUser,
    user_id: uuid.UUID,
    body: BalanceInput,
) -> Message:
    await opening_balances.set_balance(session, current_user, user_id, body)
    return Message(message="Balance adjustment recorded")


@router.post(
    "/setup/staff/balances/import",
    response_model=BalanceImportResult,
    summary="Validate or apply opening leave balances from a CSV export",
    status_code=200,
    description=(
        "Reads a CSV with employee_number, leave_type and balance columns (other "
        "columns are ignored), checks every row, and posts through the leave ledger "
        "only when apply is true and every row is valid. Needs hr.setup.manage for "
        "the organisation named in the request; superusers may act for any organisation."
    ),
)
async def import_staff_balances(
    *, session: SessionDep, current_user: HrSetupUser, body: BalanceImportRequest
) -> BalanceImportResult:
    return await opening_balances.import_opening_balances(session, current_user, body)
