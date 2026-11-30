"""Hooks the booking writes call so the waitlist can react (#2054, gap 8).

Kept free of ``public`` and ``service`` imports (only models, the outbox and
timezone helpers), so those modules can call it without an import cycle. Nothing
here sends mail: a freed slot is queued on the outbox, and the worker's handler
(``waitlist.notify_opened``) decides who is told.
"""

import uuid
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src import outbox
from src.utils.datetime import utc_now

from .models import BookingProfile, WaitlistEntry, WaitlistStatus
from .waitlist_transitions import move_entry

SLOT_OPENED_TOPIC = "bookings.slot_opened"


async def slot_freed(
    session: AsyncSession,
    organisation_id: str,
    *,
    provider_id: uuid.UUID,
    starts_at: datetime,
    ends_at: datetime,
    service_id: uuid.UUID | None,
    event_key: str,
) -> bool:
    """Queue a ``bookings.slot_opened`` message for time that became free (a
    cancellation, a move away, or time off removed). ``service_id`` None means every
    service the provider offers (time off). Only businesses that switched the
    waitlist on are queued. ``starts_at``/``ends_at`` are naive UTC. The caller
    commits. Returns True when a message was queued."""
    enabled = await session.scalar(
        select(BookingProfile.waitlist_enabled).where(
            BookingProfile.organisation_id == organisation_id
        )
    )
    if not enabled:
        return False
    return await outbox.enqueue(
        session,
        topic=SLOT_OPENED_TOPIC,
        organisation_id=organisation_id,
        payload={
            "provider_id": str(provider_id),
            "service_id": str(service_id) if service_id else None,
            "starts_at": starts_at.isoformat(),
            "ends_at": ends_at.isoformat(),
        },
        dedupe_key=f"bookings-slot-opened:{event_key}",
    )


async def close_for_booking(
    session: AsyncSession,
    organisation_id: str,
    *,
    contact_id: str,
    service_id: uuid.UUID,
    wanted_on: object,
) -> None:
    """The customer booked this service on this local date: their active entry for it
    is closed (``booked``), through the waitlist guard. No commit."""
    entries = await session.scalars(
        select(WaitlistEntry)
        .where(
            WaitlistEntry.organisation_id == organisation_id,
            WaitlistEntry.contact_id == contact_id,
            WaitlistEntry.service_id == service_id,
            WaitlistEntry.wanted_on == wanted_on,
            WaitlistEntry.status == WaitlistStatus.ACTIVE.value,
        )
        .with_for_update()
    )
    for entry in entries:
        move_entry(entry, WaitlistStatus.BOOKED, now=utc_now())
