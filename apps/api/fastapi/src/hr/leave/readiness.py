"""Whether a staff member may submit leave of a given type (#2873).

Moved from ``src/baseline/service.py``: the opening balance check reads HR's
leave ledger, so it is HR's. ``require_ready`` (employment set up and active in
the department) is the staff directory's, in ``src/staff/service.py``.
"""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from src.exceptions import AppException
from src.hr.leave import ledger
from src.hr.leave.models import UNTRACKED_LEAVE_TYPES
from src.staff.models import StaffCredential
from src.staff.service import require_ready


async def require_leave_ready(
    session: AsyncSession, user_id: uuid.UUID, department_id: str, leave_type: str
) -> None:
    await require_ready(session, user_id, department_id)
    if leave_type in {item.value for item in UNTRACKED_LEAVE_TYPES}:
        return
    if await session.get(StaffCredential, user_id) and not await ledger.has_entry(
        session, user_id, leave_type
    ):
        raise AppException(
            "Verify the opening balance for this leave type before submission", 409
        )
