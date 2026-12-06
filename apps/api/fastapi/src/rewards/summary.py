"""Barrels-wide rewards summary (#2729): level and points, derived on every read.

Points are status only. They are not redeemable, not transferable, not
purchasable and never stored: no table holds a balance, and no row is written
here. Each qualifying action is read from the record that already holds it,
filtered to the signed-in person and to non-reversed actions, then aggregated
in one SQL statement per shape (counts by source, and the newest ten).

Where a source's table has no link to a person, the qualifying-action ledger
(``rewards.entry``) is read instead. That ledger is the one place the platform
records a person's action for such a source, so a source with no programme in
the organisation shows zero until its product emits the action.

Nothing is earned for opening the app, signing in or viewing a page, and a
payment's size never changes its points. The levels use a fixed threshold table.
"""

import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any, Final

from sqlalchemy import Select, and_, cast, func, literal, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.types import Text

from src.bookings.models import Booking, BookingEvent, BookingStatus, Customer
from src.contacts.models import Contact
from src.events.models import Admission, Order, Ticket
from src.events.transitions import OrderStatus, TicketStatus

from . import sources
from .models import Entry, EntryKind, EntryStatus
from .models_gamification import CheckIn
from .schemas import (
    RewardsSummaryActionPublic,
    RewardsSummaryAppPublic,
    RewardsSummaryPublic,
)

#: The apps the summary reports, in display order. Every catalogue source names one.
APPS: Final[tuple[str, ...]] = (
    "events",
    "bookings",
    "billing",
    "payments",
    "check-ins",
)
APP_LABELS: Final[dict[str, str]] = {
    "events": "Events",
    "bookings": "Bookings",
    "billing": "Billing",
    "payments": "Payments",
    "check-ins": "Check-ins",
}

#: (level, name, points needed to reach it). Fixed; the top level has no next level.
LEVELS: Final[tuple[tuple[int, str, int], ...]] = (
    (1, "Newcomer", 0),
    (2, "Explorer", 20),
    (3, "Regular", 50),
    (4, "Local", 100),
    (5, "Trailblazer", 200),
    (6, "Champion", 400),
    (7, "Legend", 800),
)

RECENT_LIMIT: Final = 10


@dataclass(frozen=True)
class Level:
    number: int
    name: str
    points_into_level: int
    #: Points from this level's threshold to the next one; None at the top level.
    points_for_next_level: int | None


def level_for(points: int) -> Level:
    """The highest level whose threshold the points reach."""
    index = 0
    for position, (_, _, threshold) in enumerate(LEVELS):
        if points >= threshold:
            index = position
    number, name, threshold = LEVELS[index]
    if index + 1 < len(LEVELS):
        band = LEVELS[index + 1][2] - threshold
    else:
        band = None
    return Level(
        number=number,
        name=name,
        points_into_level=points - threshold,
        points_for_next_level=band,
    )


# --- one SELECT per source shape: (source_type, source_id, occurred_at) ----------


def _text(value: str) -> Any:
    return cast(literal(value), Text)


def _events_admission(user_id: uuid.UUID) -> Select[Any]:
    return (
        select(
            _text(sources.EVENTS_ADMISSION).label("source_type"),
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


def _bookings_completed(user_id: uuid.UUID) -> Select[Any]:
    """Completed bookings a business marked by hand (#2729 review).

    The system's own completion (``bookings.lifecycle``, 48 hours after the end)
    passes ``earns_reward=False`` and writes its completion event with no actor.
    Only a completion with a staff actor earns, the same rule as
    ``bookings.public.transition``. The completion time is that event's
    ``created_at``, not the scheduled end.
    """
    completion = BookingEvent
    return (
        select(
            _text(sources.BOOKINGS_COMPLETED).label("source_type"),
            cast(Booking.id, Text).label("source_id"),
            completion.created_at.label("occurred_at"),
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
            completion,
            and_(
                completion.booking_id == Booking.id,
                completion.to_status == BookingStatus.COMPLETED.value,
                completion.actor_user_id.is_not(None),
            ),
        )
        .where(
            Contact.user_id == user_id,
            Contact.erased_at.is_(None),
            Booking.status == BookingStatus.COMPLETED.value,
        )
    )


def _venue_check_in(user_id: uuid.UUID) -> Select[Any]:
    return select(
        _text(sources.VENUE_CHECK_IN).label("source_type"),
        cast(CheckIn.id, Text).label("source_id"),
        CheckIn.created_at.label("occurred_at"),
    ).where(CheckIn.user_id == user_id)


#: Sources read from their own record. Any other catalogue source is read from the
#: qualifying-action ledger, so a source added to the catalogue counts without a
#: change to this module.
DIRECT_READERS: Final[dict[str, Callable[[uuid.UUID], Select[Any]]]] = {
    sources.EVENTS_ADMISSION: _events_admission,
    sources.BOOKINGS_COMPLETED: _bookings_completed,
    sources.VENUE_CHECK_IN: _venue_check_in,
}


def ledger_sources() -> tuple[str, ...]:
    return tuple(key for key in sources.QUALIFYING_SOURCES if key not in DIRECT_READERS)


def _ledger(user_id: uuid.UUID, keys: Sequence[str]) -> Select[Any]:
    """One row per (source, source id): a source credited to several programmes
    of an organisation counts once. Reversed earns count for nothing."""
    return (
        select(
            cast(Entry.source_type, Text).label("source_type"),
            cast(Entry.source_id, Text).label("source_id"),
            func.min(Entry.created_at).label("occurred_at"),
        )
        .where(
            Entry.account_id == user_id,
            Entry.kind == EntryKind.EARN.value,
            Entry.status != EntryStatus.REVERSED.value,
            Entry.source_type.in_(keys),
        )
        .group_by(Entry.source_type, Entry.source_id)
    )


def _actions(user_id: uuid.UUID) -> Any:
    selects = [reader(user_id) for reader in DIRECT_READERS.values()]
    selects.append(_ledger(user_id, ledger_sources()))
    return union_all(*selects).subquery("actions")


async def summary_for(
    session: AsyncSession, user_id: uuid.UUID
) -> RewardsSummaryPublic:
    actions = _actions(user_id)
    per_source = (
        await session.execute(
            select(actions.c.source_type, func.count().label("actions")).group_by(
                actions.c.source_type
            )
        )
    ).all()
    newest = (
        await session.execute(
            select(actions.c.source_type, actions.c.source_id, actions.c.occurred_at)
            .order_by(actions.c.occurred_at.desc(), actions.c.source_id.desc())
            .limit(RECENT_LIMIT)
        )
    ).all()

    app_points = dict.fromkeys(APPS, 0)
    app_actions = dict.fromkeys(APPS, 0)
    for source_type, count in per_source:
        source = sources.QUALIFYING_SOURCES[source_type]
        app_points[source.app] += count * source.points
        app_actions[source.app] += count
    points = sum(app_points.values())
    level = level_for(points)

    return RewardsSummaryPublic(
        points=points,
        level=level.number,
        level_name=level.name,
        points_into_level=level.points_into_level,
        points_for_next_level=level.points_for_next_level,
        by_app=[
            RewardsSummaryAppPublic(
                key=app,
                label=APP_LABELS[app],
                points=app_points[app],
                actions=app_actions[app],
            )
            for app in APPS
        ],
        recent=[
            RewardsSummaryActionPublic(
                app=sources.QUALIFYING_SOURCES[row.source_type].app,
                kind=row.source_type,
                label=sources.QUALIFYING_SOURCES[row.source_type].label,
                occurred_at=row.occurred_at,
            )
            for row in newest
        ],
    )
