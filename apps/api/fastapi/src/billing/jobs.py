"""Worker jobs of the billing domain (listed in ``register.py``).

Task dependencies are imported inside each job: the worker health probe loads
``WorkerSettings`` (and so this module) without them.
"""

import logging
from typing import Any

from src.worker.cron_monitor import monitored

logger = logging.getLogger(__name__)


@monitored(schedule="*/10 * * * *", checkin_margin=10, max_runtime=10)
async def sync_bookings_seats(ctx: dict[str, Any]) -> int:
    """Set each paying Bookings subscription's extra-login quantity to its active staff
    logins minus one (#2898; idempotent, see ``seat_sync``). A run in which any
    subscription failed raises, so the failure shows in Sentry Crons and the worker log;
    the next run retries it."""
    from src.billing import seat_sync
    from src.billing.gateway import stripe_gateway
    from src.database import async_session_factory

    job_id = str(ctx.get("job_id", ""))
    async with async_session_factory() as session:
        result = await seat_sync.reconcile_bookings_seats(session, stripe_gateway)
    if result.failed:
        raise RuntimeError(f"{result.failed} seat syncs failed")
    logger.info(
        "sync_bookings_seats checked=%s changed=%s job_id=%s",
        result.checked,
        result.changed,
        job_id,
    )
    return result.changed
