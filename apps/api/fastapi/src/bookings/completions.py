"""Bookings-owned read of completions that earn a person's Barrels reward (#2729).

Owned here because the completion history (``BookingEvent``) is Bookings' own
record. Other modules get the rule from this select, not by reading the rows.

A completion earns only when the business marked the booking done (Studio, staff
or an API key). Both go through ``studio._finish``, which writes
``BUSINESS_COMPLETED_NOTE`` on the completion event. The system's automatic
completion (``lifecycle``, 48 hours after the end) writes its own note and earns
nothing. The actor is not used: an API-key completion has none.

The note is the only marker today (``booking_event.reason`` is a staff-facing enum,
so it is not reused). A dedicated column would need a migration and an owner go-ahead.
"""

import uuid
from typing import Any

from sqlalchemy import Select, and_, select

from src.contacts.models import Contact

from .models import Booking, BookingEvent, BookingStatus, Customer

#: The note Studio writes when the business marks a booking completed.
BUSINESS_COMPLETED_NOTE = "Marked by the business"


def staff_marked_completions(user_id: uuid.UUID) -> Select[Any]:
    """(booking_id, completed_at) for the person's business-marked completions.

    ``completed_at`` is the completion event's time, not the scheduled end. A
    booking reaches the person through the customer's active contact in the same
    organisation, linked to their account.
    """
    return (
        select(
            Booking.id.label("booking_id"),
            BookingEvent.created_at.label("completed_at"),
        )
        .join(Customer, Customer.id == Booking.customer_id)
        .join(
            Contact,
            and_(
                Contact.id == Customer.contact_id,
                Contact.organisation_id == Booking.organisation_id,
            ),
        )
        .join(
            BookingEvent,
            and_(
                BookingEvent.booking_id == Booking.id,
                BookingEvent.to_status == BookingStatus.COMPLETED.value,
                BookingEvent.note == BUSINESS_COMPLETED_NOTE,
            ),
        )
        .where(
            Contact.user_id == user_id,
            Contact.erased_at.is_(None),
            Booking.status == BookingStatus.COMPLETED.value,
        )
    )
