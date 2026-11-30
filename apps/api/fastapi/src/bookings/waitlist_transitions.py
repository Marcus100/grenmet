"""Waitlist entry state machine: a table, and the one guard that moves an entry.

An entry is ``active`` until it closes: ``booked`` (the customer booked that
service on that date), ``left`` (the leave link), ``removed`` (staff, or a contact
merge that kept the other entry) or ``expired`` (its date ended). Closed entries
never reopen. Every change goes through :func:`move_entry`, which checks this table
and sets ``closed_at``. Inserting an entry (``active``) and erasing one (a delete)
are outcomes, not moves, so they are written where the row is made or removed.
No database access here.
"""

from datetime import datetime

from .exceptions import BookingConflictError
from .models import WaitlistEntry, WaitlistStatus

TRANSITIONS: dict[WaitlistStatus, frozenset[WaitlistStatus]] = {
    WaitlistStatus.ACTIVE: frozenset(
        {
            WaitlistStatus.BOOKED,
            WaitlistStatus.LEFT,
            WaitlistStatus.REMOVED,
            WaitlistStatus.EXPIRED,
        }
    ),
    WaitlistStatus.BOOKED: frozenset(),
    WaitlistStatus.LEFT: frozenset(),
    WaitlistStatus.REMOVED: frozenset(),
    WaitlistStatus.EXPIRED: frozenset(),
}


class WaitlistMoveError(BookingConflictError):
    """A move the table does not allow (a closed entry does not reopen)."""

    def __init__(self, current: str, target: str) -> None:
        super().__init__(f"A {current} waitlist entry cannot become {target}")


def can_move(current: WaitlistStatus, target: WaitlistStatus) -> bool:
    return target in TRANSITIONS[current]


def move_entry(entry: WaitlistEntry, target: WaitlistStatus, *, now: datetime) -> None:
    """Move ``entry`` to ``target`` and stamp ``closed_at``. Raises
    :class:`WaitlistMoveError` for a move the table does not allow. No commit."""
    current = WaitlistStatus(entry.status)
    if not can_move(current, target):
        raise WaitlistMoveError(current.value, target.value)
    entry.status = target.value
    entry.closed_at = now
