"""What Events adds to Barrels rewards (#2873): read from its own records.

Installed by ``register()`` from the Events manifest's ``registrations``, so the
rewards platform module imports no Events code:

- the summary reads ``events.admission`` from admissions (valid ticket, confirmed
  order), not from the qualifying-action ledger;
- the "Verified attendee" badge counts door admissions of the person's tickets;
- the "Verified purchaser" badge counts the person's confirmed paid orders.
"""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Select, Text, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.rewards import badges, sources, summary
from src.rewards.schemas import BadgeKey

from .models import Admission, Order, Ticket
from .transitions import OrderStatus, TicketStatus


def admissions(user_id: uuid.UUID) -> Select[Any]:
    """The person's door admissions that still earn: valid ticket, confirmed order."""
    return (
        select(
            summary.source_label(sources.EVENTS_ADMISSION).label("source_type"),
            cast(Admission.id, Text).label("source_id"),
            Admission.admitted_at.label("occurred_at"),
        )
        .join(Ticket, Ticket.id == Admission.ticket_id)
        .join(Order, Order.id == Ticket.order_id)
        .where(
            Ticket.user_id == user_id,
            Ticket.status == TicketStatus.VALID.value,
            Order.status == OrderStatus.CONFIRMED.value,
        )
    )


async def attended(
    session: AsyncSession, user_id: uuid.UUID
) -> tuple[int, datetime | None]:
    count, since = (
        await session.execute(
            select(func.count(), func.min(Admission.admitted_at))
            .select_from(Admission)
            .join(Ticket, Ticket.id == Admission.ticket_id)
            .where(Ticket.user_id == user_id)
        )
    ).one()
    return count, since


async def purchased(
    session: AsyncSession, user_id: uuid.UUID
) -> tuple[int, datetime | None]:
    count, since = (
        await session.execute(
            select(func.count(), func.min(Order.created_at)).where(
                Order.user_id == user_id,
                Order.status == "confirmed",
                Order.total_minor > 0,
            )
        )
    ).one()
    return count, since


def register() -> None:
    summary.register_reader(sources.EVENTS_ADMISSION, admissions)
    badges.register_counter(BadgeKey.VERIFIED_ATTENDEE, attended)
    badges.register_counter(BadgeKey.VERIFIED_PURCHASER, purchased)
