"""The moves of the two Printix status columns (ADR-0060). Every status write is here.

Event: ``open`` to ``closed``, one way. Ticket: ``valid`` to ``void`` and back, but
an admitted ticket cannot be voided. The admission and void races are settled by
their conditional UPDATEs in ``service.py``; these guards refuse the moves that
are never allowed, before any statement runs.
"""

from src.utils.datetime import utc_now

from .constants import (
    TicketingEventStatus,
    TicketingScanExportStatus,
    TicketingTicketStatus,
)
from .exceptions import TicketingConflict
from .models import TicketingEvent, TicketingScanExport

EVENT_TRANSITIONS: dict[str, frozenset[str]] = {
    TicketingEventStatus.OPEN.value: frozenset({TicketingEventStatus.CLOSED.value}),
    TicketingEventStatus.CLOSED.value: frozenset(),
}

TICKET_TRANSITIONS: dict[str, frozenset[str]] = {
    TicketingTicketStatus.VALID.value: frozenset({TicketingTicketStatus.VOID.value}),
    TicketingTicketStatus.VOID.value: frozenset({TicketingTicketStatus.VALID.value}),
}


def move_event(event: TicketingEvent, target: TicketingEventStatus) -> None:
    """Close an event. Opening a closed one is refused; closing twice is a no-op.

    Closing records ``closed_at``, the cutoff for offline scans. There is no reopen
    move, so ``closed_at`` is never cleared; a reopen would have to clear it here.
    """
    current = event.status
    if current == target.value:
        return
    if target.value not in EVENT_TRANSITIONS.get(current, frozenset()):
        raise TicketingConflict("This event cannot move to that status")
    event.status = target.value
    event.closed_at = utc_now()


def check_ticket_move(
    current: str, target: TicketingTicketStatus, *, admitted: bool
) -> None:
    """Raise unless the ticket may move to ``target``. Admitted tickets cannot be voided."""
    if target.value not in TICKET_TRANSITIONS.get(current, frozenset()):
        raise TicketingConflict("This ticket cannot move to that status")
    if target is TicketingTicketStatus.VOID and admitted:
        raise TicketingConflict(
            "This ticket was already admitted, so it cannot be voided"
        )


_EXPORT = TicketingScanExportStatus
#: Scans export: queued, then building, then ready or failed; a ready file expires.
#: A build that dies is failed (``interrupted``), never put back, so a half-built file
#: is never served. Every status write of a scans export goes through ``move_export``.
EXPORT_TRANSITIONS: dict[str, frozenset[str]] = {
    _EXPORT.QUEUED.value: frozenset({_EXPORT.BUILDING.value, _EXPORT.FAILED.value}),
    _EXPORT.BUILDING.value: frozenset({_EXPORT.READY.value, _EXPORT.FAILED.value}),
    _EXPORT.READY.value: frozenset({_EXPORT.EXPIRED.value}),
    _EXPORT.FAILED.value: frozenset(),
    _EXPORT.EXPIRED.value: frozenset(),
}


def move_export(export: TicketingScanExport, target: TicketingScanExportStatus) -> None:
    """Move a scans export to ``target`` or raise ``TicketingConflict``."""
    if target.value not in EXPORT_TRANSITIONS.get(export.status, frozenset()):
        raise TicketingConflict("This export cannot move to that status")
    export.status = target.value
    export.updated_at = utc_now()
