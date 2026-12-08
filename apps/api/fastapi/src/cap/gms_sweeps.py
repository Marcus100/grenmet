"""GMS notification sweeps of the cap module (#2873).

They moved here from ``src/notifications/gms_sweeps.py``, which keeps the shared
helpers and the runner. ``run`` is listed in ``register.py``
(``notification_sweeps``) and runs every five minutes in the worker job
``run_gms_notification_sweeps``. Each sweep calls ``gms.tell`` with a
``dedupe_key`` built from the item, so a second run never notifies twice.
Notifications carry a summary and a link only.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.cap.models import (
    CapAlert,
    CapInfo,
    CapLifecycleState,
    CapMessageType,
    CapStatus,
)
from src.notifications import gms, gms_sweeps
from src.utils.timezones import GRENADA
from src.worker.config import worker_settings

WARNING_LEAD = timedelta(hours=1)
DELIVERY_LOOKBACK = timedelta(hours=24)


async def warning_expiring(session: AsyncSession, now: datetime | None = None) -> int:
    """One hour before a published warning expires, if nothing replaced it."""
    from src.cap.notifications import headline

    moment = gms_sweeps.naive_utc(gms_sweeps.utc_moment(now))
    expiry = func.max(CapInfo.expires)
    rows = (
        await session.execute(
            select(CapAlert, expiry)
            .join(CapInfo, CapInfo.alert_id == CapAlert.id)
            .where(
                CapAlert.lifecycle_state == CapLifecycleState.PUBLISHED,
                CapAlert.status == CapStatus.ACTUAL,
                CapAlert.msg_type.in_((CapMessageType.ALERT, CapMessageType.UPDATE)),
            )
            .group_by(CapAlert.id)
            .having(expiry > moment, expiry <= moment + WARNING_LEAD)
            .order_by(expiry)
            .limit(gms_sweeps.MAX_ROWS)
        )
    ).all()
    if not rows:
        return 0
    recipients = await gms.duty_or_holders(
        session, gms.CAP_DUTY_PERMISSIONS, now=gms_sweeps.utc_moment(now)
    )
    told = 0
    for alert, expires in rows:
        told += await gms.tell(
            session,
            gms.WARNING_EXPIRING,
            recipients | {alert.created_by_user_id},
            {
                "headline": await headline(session, alert),
                "identifier": alert.identifier,
                "expires": expires.replace(tzinfo=UTC)
                .astimezone(GRENADA)
                .strftime("%H:%M"),
            },
            link_path=gms.alert_link(alert.identifier, alert.id, public=False),
            entity_type="cap_alert",
            entity_id=str(alert.id),
            dedupe_key=f"{gms.WARNING_EXPIRING}:{alert.id}",
        )
    return told


async def delivery_failed(session: AsyncSession, now: datetime | None = None) -> int:
    """Warning deliveries (CAP publish jobs) that used every attempt.

    Moved from the eRegister ``send_failed`` sweep: same notification kind,
    recipients and dedupe key (``send_failed:cap_job:<id>``), so a job told
    before the move is not told again.
    """
    from src.cap.publish import dispatch

    jobs = await dispatch.exhausted_jobs(
        session=session,
        max_attempts=worker_settings.CAP_JOB_MAX_ATTEMPTS,
        window=DELIVERY_LOOKBACK,
    )
    if not jobs:
        return 0
    recipients = await gms.duty_or_holders(
        session, gms.SENDER_PERMISSIONS, now=gms_sweeps.utc_moment(now)
    )
    told = 0
    for job in jobs[: gms_sweeps.MAX_ROWS]:
        told += await gms.tell(
            session,
            gms.SEND_FAILED,
            recipients,
            {
                "what": "warning delivery",
                "detail": f"The {job.kind} delivery of a warning failed after {job.attempts} attempts.",
            },
            link_path="/cap/integrations",
            entity_type="cap_job",
            entity_id=str(job.id),
            dedupe_key=f"{gms.SEND_FAILED}:cap_job:{job.id}",
        )
    return told


async def run(session: AsyncSession, now: datetime | None = None) -> int:
    """Warning expiring and failed warning deliveries (main database only)."""
    return await gms_sweeps.run_steps(
        session,
        {
            "warning_expiring": lambda: warning_expiring(session, now),
            "delivery_failed": lambda: delivery_failed(session, now),
        },
    )
