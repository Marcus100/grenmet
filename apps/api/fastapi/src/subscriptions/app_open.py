"""The "now open" mail for a launched app's notify list (#2495).

An admin request queues one outbox row (``request_send``). The ARQ worker's
``drain_outbox`` job then runs ``send_batch``, which claims up to
``APP_OPEN_BATCH_SIZE`` rows and queues their mail in the same transaction:

- Only ``confirmed`` rows with an address that is not suppressed are claimed.
  Pending and unsubscribed rows never match, and an unsubscribed row stays so.
- A claim is ``SELECT ... FOR UPDATE SKIP LOCKED`` on rows whose ``notified_at``
  is NULL, and it sets ``notified_at`` in that same transaction. Two runs (or two
  workers) therefore never claim the same row, and a row is marked only when its
  mail is queued. A crash rolls both back, so a row is never left marked unsent.
- A full batch queues the next step, paced after this one. A short batch ends it.
- Each mail carries a one-click unsubscribe link (the same signed token as other
  lists) and a per-row dedupe key, as a second guard.

Personal data: addresses are never logged. Logs carry counts only.
"""

import logging
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src import outbox
from src.email_config import email_settings
from src.email_layout import CARD_TEMPLATE, Action, EmailCard, to_props
from src.notifications import service as notification_service
from src.notifications.models import EmailSuppression
from src.utils.datetime import utc_now

from . import app_waitlist, service
from .config import subscriptions_settings
from .exceptions import AppOpenNotLaunchedError
from .models import ListSubscription, SubscriptionStatus

logger = logging.getLogger(__name__)

REQUEST_TOPIC = "subscriptions.app_open"


@dataclass(frozen=True)
class AppOpenCounts:
    to_send: int
    already_sent: int
    suppressed: int


def _suppressed() -> Any:
    # New suppressions keep only the keyed hash; legacy rows the plaintext address.
    return exists().where(
        or_(
            EmailSuppression.email_hash == ListSubscription.email_hash,
            EmailSuppression.email == ListSubscription.email,
        )
    )


def _confirmed_on(app_id: str) -> tuple[Any, ...]:
    return (
        ListSubscription.list_key == app_waitlist.list_key(app_id),
        ListSubscription.status == SubscriptionStatus.CONFIRMED.value,
        ListSubscription.email.is_not(None),
    )


def _naive(moment: datetime) -> datetime:
    """Outbox timestamps are naive UTC (``src.utils.datetime.utc_now``)."""
    return moment.astimezone(UTC).replace(tzinfo=None) if moment.tzinfo else moment


async def counts(session: AsyncSession, app_id: str) -> AppOpenCounts:
    """What a run would do, read only. Nothing is claimed or queued."""
    suppressed = _suppressed()
    row = (
        await session.execute(
            select(
                func.count(ListSubscription.id)
                .filter(ListSubscription.notified_at.is_(None), ~suppressed)
                .label("to_send"),
                func.count(ListSubscription.id)
                .filter(ListSubscription.notified_at.is_not(None))
                .label("already_sent"),
                func.count(ListSubscription.id)
                .filter(ListSubscription.notified_at.is_(None), suppressed)
                .label("suppressed"),
            ).where(*_confirmed_on(app_id))
        )
    ).one()
    return AppOpenCounts(
        to_send=int(row.to_send),
        already_sent=int(row.already_sent),
        suppressed=int(row.suppressed),
    )


async def request_send(
    session: AsyncSession, *, app_id: str, requested_by: uuid.UUID
) -> None:
    """Queue one send run for a launched app. The caller commits.

    Each request is its own outbox row. Repeats are safe: the claim in
    ``send_batch`` means a row is mailed at most once however many runs there are."""
    if app_waitlist.launched_app(app_id) is None:
        raise AppOpenNotLaunchedError()
    await outbox.enqueue(
        session,
        topic=REQUEST_TOPIC,
        payload={"app_id": app_id, "requested_by": str(requested_by)},
        dedupe_key=f"app-open:{app_id}:{uuid.uuid4().hex}",
    )


def _claim_statement(app_id: str, limit: int) -> Any:
    return (
        select(ListSubscription)
        .where(
            *_confirmed_on(app_id),
            ListSubscription.notified_at.is_(None),
            ~_suppressed(),
        )
        .order_by(ListSubscription.confirmed_at, ListSubscription.id)
        .limit(limit)
        .with_for_update(skip_locked=True)
    )


def _mail_props(name: str, url: str, unsubscribe_link: str) -> dict[str, Any]:
    card = EmailCard(
        subject=f"{name} is now open",
        eyebrow="Now open",
        title=f"{name} is now open",
        paragraphs=(f"{name} is open. You asked us to tell you when it opened.",),
        primary=Action(f"Open {name}", url),
        quiet=f"You get this because you asked to hear when {name} opens.",
        quiet_link=Action("Stop these emails", unsubscribe_link),
        footer=email_settings.PROJECT_NAME,
    )
    # The one-click header reads ``unsubscribeLink`` (dispatch._list_headers).
    return {**to_props(card), "unsubscribeLink": unsubscribe_link}


@outbox.handler(REQUEST_TOPIC)
async def send_batch(session: AsyncSession, message: outbox.OutboxMessage) -> None:
    """One step of a send run: claim a batch, mark it and queue its mail.

    Runs in the outbox drain's transaction, so the marks and the queued mail commit
    together or not at all."""
    payload = message.payload
    app_id = str(payload.get("app_id", ""))
    launched = app_waitlist.launched_app(app_id)
    if launched is None:
        # The launch entry was removed after the request: nothing to send from.
        logger.warning("App open mail skipped: app is not launched")
        return
    now = utc_now()
    not_before = payload.get("not_before")
    base = max(now, datetime.fromisoformat(not_before)) if not_before else now
    spacing = timedelta(seconds=subscriptions_settings.APP_OPEN_SEND_SPACING_SECONDS)
    batch = subscriptions_settings.APP_OPEN_BATCH_SIZE
    rows = (await session.scalars(_claim_statement(app_id, batch))).all()
    queued = 0
    for index, row in enumerate(rows):
        if row.email is None:  # unreachable after the claim; narrows the type
            continue
        queued += int(
            await notification_service.enqueue_email_once(
                session=session,
                to_email=row.email,
                subject=f"{launched.name} is now open",
                dedupe_key=f"app-open:{app_id}:{row.id}",
                template=CARD_TEMPLATE,
                props=_mail_props(
                    launched.name, launched.url, service.unsubscribe_link(row.id)
                ),
                run_at=_naive(base + index * spacing),
            )
        )
        row.notified_at = now
        row.updated_at = now
    await session.flush()
    if len(rows) == batch:
        await outbox.enqueue(
            session,
            topic=REQUEST_TOPIC,
            payload={
                "app_id": app_id,
                "requested_by": payload.get("requested_by"),
                "not_before": _naive(base + len(rows) * spacing).isoformat(),
            },
            dedupe_key=f"app-open:{app_id}:{uuid.uuid4().hex}",
        )
    logger.info(
        "App open mail batch",
        extra={"claimed": len(rows), "queued": queued, "app_id": app_id},
    )
