"""Short booking references, such as ``BBB-1001`` (issue #1952, slice 1).

A reference is a per-business prefix and a number, unique within the business.
Staff read it, search it in Studio and quote it to a customer. It is NOT a
secret and NOT an access token: nothing public looks a booking up by it, and the
manage token or signed link stays the only way onto a manage page.

Prefix rule (``prefix_for_slug``): split the business's public slug on ``-``,
keep the letters of each part, take the first letter of up to three parts, and
pad with the slug's own letters to three. A slug with no letters gives ``BKG``.
``babydoll-beauty-bar`` gives ``BBB``. The prefix is stored on the profile the
first time a booking is made, so renaming the slug does not change references.

Number rule: each profile has ``reference_next`` (starts at 1001). Assigning a
reference takes the next number with one atomic ``UPDATE ... RETURNING``, which
locks the profile row until the caller's transaction ends. Two bookings for one
business therefore never share a number, and a rolled-back booking gives its
number back.

The migration ``bookingshortrefs20261129`` keeps its own copy of ``prefix_for_slug``
so that later edits here never rewrite an old migration's result.
"""

import re

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from src.bookings.models import Booking, BookingProfile

FIRST_NUMBER = 1001
FALLBACK_PREFIX = "BKG"
_LETTERS = re.compile(r"[^a-z]")


def prefix_for_slug(slug: str) -> str:
    """The three-letter prefix for a public slug (see the module docstring)."""
    parts = [_LETTERS.sub("", part) for part in slug.lower().split("-")]
    parts = [part for part in parts if part]
    if not parts:
        return FALLBACK_PREFIX
    initials = "".join(part[0] for part in parts[:3])
    letters = (initials + "".join(parts))[:3]
    return letters.upper().ljust(3, "X")


def format_reference(prefix: str, number: int) -> str:
    return f"{prefix}-{number}"


async def reserve(
    session: AsyncSession, profile: BookingProfile, count: int
) -> tuple[str, int]:
    """Take ``count`` consecutive numbers in the caller's transaction.

    Returns the prefix and the first number. One ``UPDATE`` locks the profile row
    and moves the counter. The prefix is set on the first call only (``COALESCE``).
    Callers that allocate many numbers should do it as late as they can, because the
    lock is held until their transaction ends (see ``acuity_import``)."""
    prefix = prefix_for_slug(profile.public_slug)
    row = (
        await session.execute(
            update(BookingProfile)
            .where(BookingProfile.id == profile.id)
            .values(
                reference_next=BookingProfile.reference_next + count,
                reference_prefix=func.coalesce(BookingProfile.reference_prefix, prefix),
            )
            .returning(BookingProfile.reference_prefix, BookingProfile.reference_next)
        )
    ).one()
    return row.reference_prefix, row.reference_next - count


async def next_reference(session: AsyncSession, profile: BookingProfile) -> str:
    """Take the next reference for ``profile`` in the caller's transaction."""
    prefix, number = await reserve(session, profile, 1)
    return format_reference(prefix, number)


async def reserve_committed(profile: BookingProfile, count: int) -> tuple[str, int]:
    """Take ``count`` numbers in a short transaction of its own, committed here.

    Used by bulk imports, which must reserve their block before they write any
    booking: the profile row lock is then held only for this one ``UPDATE``, never
    while another transaction waits on a booking the import holds. Numbers in the
    block that go unused stay unused. That leaves gaps, which is fine: references
    must be unique, not gap-free."""
    from src.database import async_session_factory

    async with async_session_factory() as session:
        block = await reserve(session, profile, count)
        await session.commit()
    return block


# Bookings numbered per business in one transaction, and businesses per worker run.
BACKFILL_BOOKINGS = 500
BACKFILL_ORGANISATIONS = 10


async def backfill_organisation(
    session: AsyncSession, organisation_id: str, *, limit: int = BACKFILL_BOOKINGS
) -> int:
    """Number up to ``limit`` bookings of one business that have no reference.

    Locks the profile row, then those bookings, for the caller's transaction only.
    Numbers follow creation order from the business's counter. Returns the count."""
    profile = await session.scalar(
        select(BookingProfile)
        .where(BookingProfile.organisation_id == organisation_id)
        .with_for_update()
    )
    if profile is None:
        return 0
    bookings = list(
        await session.scalars(
            select(Booking)
            .where(
                Booking.organisation_id == organisation_id, Booking.reference.is_(None)
            )
            .order_by(Booking.created_at, Booking.id)
            .limit(limit)
            .with_for_update()
        )
    )
    if not bookings:
        return 0
    prefix, first = await reserve(session, profile, len(bookings))
    for offset, booking in enumerate(bookings):
        booking.reference = format_reference(prefix, first + offset)
    await session.flush()
    return len(bookings)


async def backfill_pending(
    session_factory: async_sessionmaker[AsyncSession],
    *,
    organisations: int = BACKFILL_ORGANISATIONS,
) -> int:
    """Number the bookings that have no reference, one business per transaction.

    The worker job (``backfill_booking_references``) runs this. Each business commits
    on its own, so no transaction holds locks across businesses. A run that finds no
    gaps costs one query. Returns the number of bookings numbered."""
    async with session_factory() as session:
        pending = list(
            await session.scalars(
                select(Booking.organisation_id)
                .join(
                    BookingProfile,
                    BookingProfile.organisation_id == Booking.organisation_id,
                )
                .where(Booking.reference.is_(None))
                .distinct()
                .limit(organisations)
            )
        )
    total = 0
    for organisation_id in pending:
        async with session_factory() as session:
            total += await backfill_organisation(session, organisation_id)
            await session.commit()
    return total


def normalise_query(text: str) -> str:
    """What a studio user typed as a reference, upper-cased and trimmed."""
    return text.strip().upper()
