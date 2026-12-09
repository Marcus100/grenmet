"""Trust signals (U4), derived from records on every read.

There is no table of badges and no write path: a badge cannot be bought, given
or transferred, only earned by the underlying record existing. Each badge says
whether its source is available. The organiser badge is read from platform
organisations; the attendee and purchaser badges come from Events, which installs
their counters with ``register_counter`` from its manifest's ``registrations``
(#2873), so rewards imports no product. A badge with no counter is unavailable.
"""

import uuid
from collections.abc import Awaitable, Callable
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations.models import (
    Membership,
    MembershipStatus,
    OrganisationStatus,
    PlatformOrganisation,
)

from .schemas import BadgeKey, BadgePublic

_LABELS = {
    BadgeKey.VERIFIED_ORGANISER: (
        "Verified organiser",
        "You act for an organisation Barrels has verified.",
    ),
    BadgeKey.VERIFIED_ATTENDEE: (
        "Verified attendee",
        "You have been admitted at the door of a real event.",
    ),
    BadgeKey.VERIFIED_PURCHASER: (
        "Verified purchaser",
        "You have completed a paid order.",
    ),
}


#: ``(session, user_id) -> (count, first earned at)`` for one badge.
Counter = Callable[[AsyncSession, uuid.UUID], Awaitable[tuple[int, datetime | None]]]

#: Badges after the organiser badge, in display order.
PRODUCT_BADGES = (BadgeKey.VERIFIED_ATTENDEE, BadgeKey.VERIFIED_PURCHASER)

_counters: dict[BadgeKey, Counter] = {}


def register_counter(key: BadgeKey, counter: Counter) -> None:
    """Make ``key`` available, counted by ``counter``; a second call replaces it."""
    if key not in PRODUCT_BADGES:
        msg = f"{key} is not a product badge"
        raise ValueError(msg)
    _counters[key] = counter


def _badge(
    key: BadgeKey,
    *,
    earned: bool,
    available: bool,
    count: int,
    since: datetime | None,
) -> BadgePublic:
    label, description = _LABELS[key]
    return BadgePublic(
        key=key,
        label=label,
        description=description,
        earned=earned,
        available=available,
        count=count,
        since=since,
    )


async def badges_for(session: AsyncSession, user_id: uuid.UUID) -> list[BadgePublic]:
    organisers = (
        await session.execute(
            select(func.count(), func.min(PlatformOrganisation.verified_at))
            .select_from(Membership)
            .join(
                PlatformOrganisation,
                PlatformOrganisation.id == Membership.organisation_id,
            )
            .where(
                Membership.user_id == user_id,
                Membership.status == MembershipStatus.ACTIVE.value,
                PlatformOrganisation.verified_at.is_not(None),
                PlatformOrganisation.status == OrganisationStatus.ACTIVE.value,
            )
        )
    ).one()
    result = [
        _badge(
            BadgeKey.VERIFIED_ORGANISER,
            earned=organisers[0] > 0,
            available=True,
            count=organisers[0],
            since=organisers[1],
        )
    ]
    for key in PRODUCT_BADGES:
        counter = _counters.get(key)
        count, since = await counter(session, user_id) if counter else (0, None)
        result.append(
            _badge(
                key,
                earned=count > 0,
                available=counter is not None,
                count=count,
                since=since,
            )
        )
    return result
