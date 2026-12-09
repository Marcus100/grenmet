"""Checks on recorded staff facts, shared by HR Setup and the HR employment route.

Moved from ``src/hr/organisations.py`` (#2873): staff setup (platform) needs
them, and they read only staff records; HR imports them from here.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import User
from src.exceptions import AppException
from src.staff.models import EmploymentRecord, EmploymentStatus
from src.utils.timezones import GRENADA


async def validate_supervisor(
    session: AsyncSession,
    supervisor_id: uuid.UUID | None,
    organisation_id: str,
    target_user_id: uuid.UUID | None = None,
) -> None:
    if supervisor_id is None:
        return
    employment = await session.scalar(
        select(EmploymentRecord)
        .join(User, User.id == EmploymentRecord.user_id)
        .where(
            EmploymentRecord.user_id == supervisor_id,
            EmploymentRecord.organisation_id == organisation_id,
            EmploymentRecord.status == EmploymentStatus.ACTIVE,
            User.is_active.is_(True),
        )
    )
    if employment is None:
        raise AppException(
            "Supervisor must be an active employee in the same organisation", 400
        )
    visited = {target_user_id} if target_user_id else set()
    cursor: uuid.UUID | None = supervisor_id
    while cursor:
        if cursor in visited:
            raise AppException(
                "Supervisor assignment would create a reporting cycle", 400
            )
        visited.add(cursor)
        record = await session.scalar(
            select(EmploymentRecord).where(EmploymentRecord.user_id == cursor)
        )
        cursor = record.supervisor_id if record else None


async def validate_service_facts(
    updates: dict[str, Any], employment: EmploymentRecord | None
) -> None:
    """Validate recorded HR facts without deriving service or leave eligibility."""

    def value(key: str) -> Any:
        return updates.get(key, getattr(employment, key, None))

    start = value("start_date")
    end = value("probation_end_date")
    completed = value("probation_completed_date")
    if start and any(day and day < start for day in (end, completed)):
        raise AppException(
            "Probation dates must not precede employment commencement", 400
        )
    last_day = value("end_date")
    if start and last_day and last_day < start:
        raise AppException("End date must not precede employment commencement", 400)
    if completed and completed > datetime.now(GRENADA).date():
        raise AppException(
            "Probation completion must be a recorded past or current date", 400
        )
    recorded = any(
        value(key) is not None
        for key in (
            "continuous_service_date",
            "probation_end_date",
            "probation_completed_date",
        )
    )
    source = value("service_details_source")
    if recorded and (not source or not source.strip()):
        raise AppException(
            "Provide the HR source for recorded service and probation facts", 400
        )
