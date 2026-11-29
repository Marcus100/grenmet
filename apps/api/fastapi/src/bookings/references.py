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

from sqlalchemy import func, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings.models import BookingProfile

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


async def next_reference(session: AsyncSession, profile: BookingProfile) -> str:
    """Take the next reference for ``profile`` in the caller's transaction.

    Runs as an ``UPDATE`` so the row lock and the increment are one step. The
    prefix is set on the first call only (``COALESCE``)."""
    prefix = prefix_for_slug(profile.public_slug)
    row = (
        await session.execute(
            update(BookingProfile)
            .where(BookingProfile.id == profile.id)
            .values(
                reference_next=BookingProfile.reference_next + 1,
                reference_prefix=func.coalesce(BookingProfile.reference_prefix, prefix),
            )
            .returning(BookingProfile.reference_prefix, BookingProfile.reference_next)
        )
    ).one()
    return format_reference(row.reference_prefix, row.reference_next - 1)


def normalise_query(text: str) -> str:
    """What a studio user typed as a reference, upper-cased and trimmed."""
    return text.strip().upper()
