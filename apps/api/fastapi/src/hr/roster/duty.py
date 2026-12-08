"""The GMS duty roster for staff notifications (#2873).

Moved from ``src/notifications/gms.py``: notifications defines the hook
(``gms.set_duty_roster``) and HR, which owns the roster, installs this at
startup (``registrations`` in ``src/hr/register.py``). A work shift with no
printed hours covers its whole day; a shift that ends at or before it starts
ends the next day.
"""

import uuid
from datetime import datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.baseline.department import GMS_DEPARTMENT_IDS
from src.hr.roster.models import (
    ROSTER_VISIBLE_PERIOD_STATUSES,
    RosterAssignment,
    RosterPeriod,
    ShiftCatalog,
    ShiftCategory,
)
from src.notifications import gms
from src.utils.timezones import GRENADA


def register() -> None:
    gms.set_duty_roster(gms_duty_roster)


def _clock(value: str | None) -> time | None:
    if not value:
        return None
    try:
        hour, minute = value.split(":")[:2]
        return time(int(hour), int(minute))
    except ValueError:
        return None


def _on_shift(shift: ShiftCatalog, day: datetime, now: datetime) -> bool:
    """Whether ``shift`` worked on ``day`` (local midnight) covers ``now``."""
    start, end = _clock(shift.start_time), _clock(shift.end_time)
    if start is None or end is None:
        # A work shift with no printed hours covers its whole day.
        return day <= now < day + timedelta(days=1)
    began = day.replace(hour=start.hour, minute=start.minute)
    ended = day.replace(hour=end.hour, minute=end.minute)
    if shift.ends_next_day or ended <= began:
        ended += timedelta(days=1)
    return began <= now < ended


async def gms_duty_roster(
    session: AsyncSession, now: datetime
) -> tuple[set[uuid.UUID], bool]:
    """Who the published GMS roster has on shift now, and whether it covers today.

    The second value is False when no published roster row exists for today, so
    callers can tell "nobody is on shift" from "no roster was entered".
    """
    moment = now.astimezone(GRENADA)
    today = moment.date()
    rows = await session.execute(
        select(RosterAssignment.user_id, RosterAssignment.assignment_date, ShiftCatalog)
        .join(RosterPeriod, RosterPeriod.id == RosterAssignment.roster_period_id)
        .join(ShiftCatalog, ShiftCatalog.code == RosterAssignment.shift_code)
        .where(
            RosterPeriod.department_id.in_(GMS_DEPARTMENT_IDS),
            RosterPeriod.status.in_(ROSTER_VISIBLE_PERIOD_STATUSES),
            RosterAssignment.assignment_date.in_((today - timedelta(days=1), today)),
        )
    )
    on_duty: set[uuid.UUID] = set()
    covered = False
    for user_id, assignment_date, shift in rows.all():
        if assignment_date == today:
            covered = True
        if shift.category != ShiftCategory.WORK:
            continue
        day = datetime.combine(assignment_date, time(0), tzinfo=GRENADA)
        if _on_shift(shift, day, moment):
            on_duty.add(user_id)
    return on_duty, covered
