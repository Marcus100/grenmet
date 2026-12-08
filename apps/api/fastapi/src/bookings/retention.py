"""Old manage links stop working (docs/security.md, Data retention; #2873).

``booking.manage_token_hash`` and ``manage_secret_hash`` are cleared once a
booking ended more than ``BOOKING_TOKEN_RETENTION_DAYS`` ago, so every old
manage link stops working. Run daily by the ``clear_old_booking_manage_tokens``
job (``jobs.py``). It moved here from the platform purge
(``src/worker/retention.py``), which no longer imports Bookings.

Idempotent (a second run finds nothing past the cutoff), batched so no single
statement holds a long lock, and logs counts only.
"""

import logging
from datetime import datetime, timedelta

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.bookings.models import Booking
from src.utils.datetime import utc_now

logger = logging.getLogger(__name__)

BOOKING_TOKEN_RETENTION_DAYS = 90
BATCH_SIZE = 500


async def clear_old_manage_tokens(
    *, session: AsyncSession, now: datetime | None = None
) -> int:
    """Clear both manage hashes of bookings that ended over 90 days ago."""
    cutoff = (now or utc_now()) - timedelta(days=BOOKING_TOKEN_RETENTION_DAYS)
    total = 0
    while True:
        ids = (
            select(Booking.id)
            .where(
                or_(
                    Booking.manage_token_hash.is_not(None),
                    Booking.manage_secret_hash.is_not(None),
                ),
                Booking.ends_at < cutoff,
            )
            .limit(BATCH_SIZE)
        )
        result = await session.execute(
            update(Booking)
            .where(Booking.id.in_(ids))
            .values(manage_token_hash=None, manage_secret_hash=None)
        )
        await session.commit()
        count = int(getattr(result, "rowcount", 0) or 0)
        total += count
        if count < BATCH_SIZE:
            break
    logger.info("Old booking manage links cleared", extra={"booking_tokens": total})
    return total
