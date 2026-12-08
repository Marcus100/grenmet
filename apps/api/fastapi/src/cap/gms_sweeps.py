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

WARNING_LEAD = timedelta(hours=1)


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


async def run(session: AsyncSession, now: datetime | None = None) -> int:
    """Warning expiring (main database only)."""
    return await gms_sweeps.run_steps(
        session, {"warning_expiring": lambda: warning_expiring(session, now)}
    )
