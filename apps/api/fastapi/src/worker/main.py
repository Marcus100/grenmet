"""arq worker entrypoint.

Run with:  uv run --frozen --package fast-back arq src.worker.main.WorkerSettings

Polls the CAP durable outbox (cap.job_event) on a schedule and dispatches publish
side-effects. The dispatch logic lives in ``src/worker/dispatch.py`` (unit-tested
without Redis).
"""

from __future__ import annotations

import logging
from importlib import import_module
from socket import gethostname
from typing import Any

from arq import cron
from arq.connections import RedisSettings

from src import operational_metrics
from src.domains import worker_jobs, worker_modules
from src.logging_config import configure_logging
from src.models_guidance.config import guidance_settings
from src.telemetry import sentry_options
from src.worker.config import worker_settings
from src.worker.cron_monitor import monitored

logger = logging.getLogger(__name__)

configure_logging()


async def startup(ctx: dict[str, Any]) -> None:  # noqa: ARG001 - arq passes ctx
    # Imported here, not at module level: the health CLI loads this module and
    # must not pull in SQLAlchemy through db_timeouts.
    from src import db_timeouts

    # Name and bound this process's database connections as the worker's.
    db_timeouts.set_process_role("worker")
    # Fail before the worker starts if task dependencies cannot load. Health
    # probes only need Redis settings and must not repeat these imports.
    for module in (
        "src.database",
        "src.cap.service",
        "src.worker.dispatch",
        "src.notifications.dispatch",
        "src.notifications.scheduler",
        "src.eregister.publisher",
        "src.billing.reminders",
        "src.worker.retention",
        "src.worker.outbox_health",
        "src.outbox",
        "src.auth.outbox_handlers",
        "src.notifications.outbox_handlers",
        "src.bookings.reminders",
        "src.bookings.outbox_handlers",
        "src.events.outbox",
        "src.events.payment_handlers",
        "src.rewards.outbox_handlers",
        "src.subscriptions.app_open",
        "src.content_distribution.outbox_handlers",
        *worker_modules(),
    ):
        import_module(module)
    # Integration event consumers (#2886): a broken manifest path stops here.
    from src import integration_events

    integration_events.install()
    from src.config import settings

    if settings.SENTRY_DSN and settings.ENVIRONMENT != "local":
        import sentry_sdk

        sentry_sdk.init(
            dsn=str(settings.SENTRY_DSN),
            environment=settings.ENVIRONMENT,
            **sentry_options(),
        )


@monitored(
    schedule="* * * * *", checkin_margin=2, max_runtime=5, min_interval_seconds=60
)
async def process_cap_jobs(ctx: dict[str, Any]) -> int:
    from src.database import async_session_factory
    from src.worker import dispatch

    async with async_session_factory() as session:
        try:
            result = await dispatch.process_due_jobs(
                session=session,
                limit=worker_settings.CAP_JOB_BATCH_SIZE,
                max_attempts=worker_settings.CAP_JOB_MAX_ATTEMPTS,
            )
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"), "process_cap_jobs", str(ctx.get("job_id", "")), False
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "process_cap_jobs", str(ctx.get("job_id", "")), True
        )
        await operational_metrics.worker_completed(ctx.get("redis"))
        return result


@monitored(schedule="*/5 * * * *", checkin_margin=5, max_runtime=5)
async def expire_cap_alerts(ctx: dict[str, Any]) -> int:
    """Expire published CAP warnings whose every info block has ended (idempotent)."""
    from src.cap import expiry
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await expiry.expire_due_alerts(session=session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"), "expire_cap_alerts", str(ctx.get("job_id", "")), False
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "expire_cap_alerts", str(ctx.get("job_id", "")), True
        )
        return result


@monitored(schedule="*/5 * * * *", checkin_margin=5, max_runtime=5)
async def ingest_cap_feeds(ctx: dict[str, Any]) -> int:
    from src.cap import service as cap_service
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await cap_service.ingest_all_active_feeds(session=session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"), "ingest_cap_feeds", str(ctx.get("job_id", "")), False
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "ingest_cap_feeds", str(ctx.get("job_id", "")), True
        )
        await operational_metrics.record_feed_success(ctx.get("redis"), "cap_feeds")
        return result


@monitored(
    schedule="* * * * *", checkin_margin=2, max_runtime=5, min_interval_seconds=60
)
async def send_notification_emails(ctx: dict[str, Any]) -> int:
    from src.database import async_session_factory
    from src.notifications import dispatch as notification_dispatch

    async with async_session_factory() as session:
        try:
            result = await notification_dispatch.process_due_deliveries(session=session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "send_notification_emails",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"),
            "send_notification_emails",
            str(ctx.get("job_id", "")),
            True,
        )
        return result


@monitored(
    schedule="* * * * *", checkin_margin=2, max_runtime=5, min_interval_seconds=60
)
async def send_outbound_emails(ctx: dict[str, Any]) -> int:
    from src.database import async_session_factory
    from src.notifications import dispatch as notification_dispatch

    async with async_session_factory() as session:
        try:
            result = await notification_dispatch.process_outbound_emails(
                session=session
            )
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "send_outbound_emails",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "send_outbound_emails", str(ctx.get("job_id", "")), True
        )
        return result


@monitored(
    schedule="* * * * *", checkin_margin=2, max_runtime=5, min_interval_seconds=60
)
async def drain_outbox(ctx: dict[str, Any]) -> int:
    """Run due platform outbox rows (email.send, ...); see ADR-0026."""
    from src import integration_events, outbox
    from src.database import async_session_factory

    # Importing these modules registers their outbox handlers (email.send,
    # rewards.qualifying_action, bookings.deposit_paid, events.notify,
    # events.order_paid, events.order_refunded, social.post.<platform>), and
    # each domain manifest's worker modules (webhook.deliver; ADR-0031).
    for module in (
        "src.auth.outbox_handlers",
        "src.notifications.outbox_handlers",
        "src.bookings.outbox_handlers",
        "src.events.outbox",
        "src.events.payment_handlers",
        "src.rewards.outbox_handlers",
        "src.subscriptions.app_open",
        "src.content_distribution.outbox_handlers",
        *worker_modules(),
    ):
        import_module(module)
    integration_events.install()

    async with async_session_factory() as session:
        try:
            result = await outbox.drain(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"), "drain_outbox", str(ctx.get("job_id", "")), False
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "drain_outbox", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(schedule="7 * * * *", checkin_margin=10, max_runtime=10)
async def enqueue_booking_reminders(ctx: dict[str, Any]) -> int:
    """Queue one reminder per booking starting within 24 hours, and the reminders
    to book again that customers asked for (both idempotent)."""
    from src.bookings import reminders
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await reminders.enqueue_due_reminders(session)
            result += await reminders.enqueue_due_rebook_reminders(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "enqueue_booking_reminders",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "enqueue_booking_reminders", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(schedule="3,18,33,48 * * * *", checkin_margin=5, max_runtime=14)
async def refresh_external_calendars(ctx: dict[str, Any]) -> int:
    """Read every enabled provider's external ICS calendar and store its busy time
    (#1977). The fetch is outbound-guarded and runs outside any database transaction."""
    from src.bookings import external_calendar
    from src.database import async_session_factory

    try:
        result = await external_calendar.refresh_due_feeds(async_session_factory)
    except Exception:
        await operational_metrics.record_job(
            ctx.get("redis"),
            "refresh_external_calendars",
            str(ctx.get("job_id", "")),
            False,
        )
        raise
    await operational_metrics.record_job(
        ctx.get("redis"), "refresh_external_calendars", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(schedule="12 * * * *", checkin_margin=10, max_runtime=10)
async def enqueue_event_reminders(ctx: dict[str, Any]) -> int:
    """Queue 24-hour reminders for Events ticket holders (idempotent)."""
    from src.database import async_session_factory
    from src.events import reminders

    async with async_session_factory() as session:
        try:
            result = await reminders.enqueue_due_reminders(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "enqueue_event_reminders",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "enqueue_event_reminders", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(
    schedule="2,7,12,17,22,27,32,37,42,47,52,57 * * * *",
    checkin_margin=5,
    max_runtime=5,
)
async def expire_unpaid_bookings(ctx: dict[str, Any]) -> int:
    """Cancel deposit bookings left unpaid past the hold; frees the slot (idempotent)."""
    from src.bookings import deposits
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await deposits.expire_unpaid(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "expire_unpaid_bookings",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "expire_unpaid_bookings", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(
    schedule="4,9,14,19,24,29,34,39,44,49,54,59 * * * *",
    checkin_margin=5,
    max_runtime=5,
)
async def expire_pending_bookings(ctx: dict[str, Any]) -> int:
    """Expire booking requests the business did not confirm in time (idempotent)."""
    from src.bookings import lifecycle
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await lifecycle.expire_stale_requests(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "expire_pending_bookings",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "expire_pending_bookings", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(schedule="37 * * * *", checkin_margin=10, max_runtime=10)
async def sweep_booking_waitlist(ctx: dict[str, Any]) -> int:
    """Hourly: expire waitlist entries whose date ended, purge closed ones after 30
    days (#2054). Mails for freed slots are sent from the outbox, not here."""
    from src.bookings import waitlist
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            expired, purged = await waitlist.sweep(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "sweep_booking_waitlist",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "sweep_booking_waitlist", str(ctx.get("job_id", "")), True
    )
    return expired + purged


@monitored(schedule="27 * * * *", checkin_margin=10, max_runtime=10)
async def complete_finished_bookings(ctx: dict[str, Any]) -> int:
    """Close bookings that ended more than 48 hours ago (idempotent; no rewards)."""
    from src.bookings import lifecycle
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await lifecycle.complete_finished_bookings(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "complete_finished_bookings",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "complete_finished_bookings", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(
    schedule="3,8,13,18,23,28,33,38,43,48,53,58 * * * *",
    checkin_margin=5,
    max_runtime=5,
)
async def expire_unpaid_event_orders(ctx: dict[str, Any]) -> int:
    """Cancel paid-tier orders left unpaid past the hold; releases stock (idempotent)."""
    from src.database import async_session_factory
    from src.events import order_fulfilment

    async with async_session_factory() as session:
        try:
            result = await order_fulfilment.expire_unpaid(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "expire_unpaid_event_orders",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "expire_unpaid_event_orders", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(schedule="*/10 * * * *", checkin_margin=5, max_runtime=5)
async def backfill_event_buyer_contacts(ctx: dict[str, Any]) -> int:
    """Link event orders to buyer contacts in bounded pages (#1986 slices 1 to 3).
    Cash walk-ins and verified online buyers. Idempotent: a page that dies before its
    commit is redone, and an empty backlog costs two queries. Logs counts only."""
    from src.database import async_session_factory
    from src.events import buyer_contacts

    page = await buyer_contacts.backfill_all(
        async_session_factory, page_size=200, max_pages=10
    )
    logger.info(
        "backfill_event_buyer_contacts linked=%s examined=%s refused=%s job_id=%s",
        page.linked,
        page.examined,
        page.refused,
        ctx.get("job_id", ""),
    )
    return page.linked


@monitored(schedule="3-59/10 * * * *", checkin_margin=5, max_runtime=5)
async def backfill_cap_webhook_secrets(ctx: dict[str, Any]) -> int:
    """Seal a bounded batch of plain CAP webhook signing secrets (#2112).

    Idempotent: only plain rows are selected, and a run that dies before its
    commit is redone. Never logs a secret, only the count."""
    from src.cap import webhook_secrets
    from src.database import async_session_factory

    async with async_session_factory() as session:
        sealed = await webhook_secrets.backfill_batch(session, limit=100)
        await session.commit()
    logger.info(
        "backfill_cap_webhook_secrets sealed=%s job_id=%s",
        sealed,
        ctx.get("job_id", ""),
    )
    return sealed


@monitored(schedule="40 * * * *", checkin_margin=10, max_runtime=10)
async def backfill_booking_references(ctx: dict[str, Any]) -> int:
    """Give a reference to any booking without one (#2118). Rolling-deploy inserts
    from the previous release have none. Idempotent: one business per transaction, and
    an empty backlog costs one query."""
    from src.bookings import references
    from src.database import async_session_factory

    numbered = await references.backfill_pending(async_session_factory)
    logger.info(
        "backfill_booking_references numbered=%s job_id=%s",
        numbered,
        ctx.get("job_id", ""),
    )
    return numbered


@monitored(schedule="17 5 * * *", checkin_margin=30, max_runtime=15)
async def evaluate_paused_businesses(ctx: dict[str, Any]) -> int:
    """Pause or resume Bookings businesses by their trial and subscription (ADR-0066
    item 6; idempotent). Does nothing while the switch is off, except resume."""
    from src.bookings import paused
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await paused.evaluate_all(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "evaluate_paused_businesses",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "evaluate_paused_businesses", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(schedule="40 4 * * *", checkin_margin=30, max_runtime=30)
async def reconcile_provider_refunds(ctx: dict[str, Any]) -> int:
    """Daily: compare captured Stripe payments' refunds with Stripe's full refund
    list and record any a truncated webhook list missed (#869). Stripe is test mode
    only (the adapter refuses any other key); with Stripe off the run does nothing.
    Returns the number of payments whose refunds changed."""
    from src.database import async_session_factory
    from src.payments import service as payments_service

    async with async_session_factory() as session:
        try:
            run = await payments_service.reconcile_recent_refunds(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "reconcile_provider_refunds",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    logger.info(
        "refund reconciliation run",
        extra={
            "checked": run.checked,
            "changed": run.changed,
            "mismatched": run.mismatched,
            "failed": run.failed,
            "skipped_legacy": run.skipped_legacy,
            "partial": run.partial,
            "provider_off": run.provider_off,
        },
    )
    await operational_metrics.record_job(
        ctx.get("redis"),
        "reconcile_provider_refunds",
        str(ctx.get("job_id", "")),
        run.failed == 0,
    )
    return run.changed


@monitored(schedule="30 11 * * *", checkin_margin=30, max_runtime=60)
async def send_daily_newsletter(ctx: dict[str, Any]) -> int:
    """Daily climate newsletter at 07:30 Grenada time; queues nothing until switched on."""
    from src.database import async_session_factory
    from src.worker import newsletter_digest

    async with async_session_factory() as session:
        try:
            result = await newsletter_digest.run_daily(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "send_daily_newsletter",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "send_daily_newsletter", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(schedule="* * * * *", checkin_margin=2, max_runtime=5)
async def release_social_posts(ctx: dict[str, Any]) -> int:
    """Queue social posts whose publish time has passed (ADR-0026 outbox; dry run)."""
    from src.content_distribution import service as content_service
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await content_service.release_due(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "release_social_posts",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "release_social_posts", str(ctx.get("job_id", "")), True
    )
    return result


@monitored(
    schedule="* * * * *", checkin_margin=2, max_runtime=5, min_interval_seconds=60
)
async def send_wis2_publications(ctx: dict[str, Any]) -> int:
    """Move queued eRegister CSV files to wis2box; no-op unless configured."""
    from src.database import async_session_factory
    from src.eregister import publisher
    from src.eregister.config import wis2box_settings

    async with async_session_factory() as session:
        try:
            run = await publisher.run_due_publications(session=session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "send_wis2_publications",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "send_wis2_publications", str(ctx.get("job_id", "")), True
        )
        # Only a run in which every transfer landed counts as fresh. A row that
        # failed (retrying or dead) leaves the timestamp where it was.
        if wis2box_settings.sink is not None and run.failed == 0:
            await operational_metrics.record_feed_success(
                ctx.get("redis"), "wis2box_publications"
            )
        return run.handled


@monitored(schedule="0 11 * * *", checkin_margin=30, max_runtime=30)
async def send_invoice_reminders(ctx: dict[str, Any]) -> int:
    """Queue payment reminders for open invoices (7 days before, due day, 7 days after)."""
    from src.billing import reminders
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            result = await reminders.send_due_reminders(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "send_invoice_reminders",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "send_invoice_reminders", str(ctx.get("job_id", "")), True
        )
        return result


@monitored(schedule="10 4 * * *", checkin_margin=30, max_runtime=30)
async def end_due_employment_records(ctx: dict[str, Any]) -> int:
    """End employment whose last day has passed; its roles end with it (#797).

    Uses the Grenada calendar date. Idempotent: only ACTIVE records are ended.
    """
    from src.database import async_session_factory
    from src.hr import employment_status
    from src.utils.timezones import local_today

    async with async_session_factory() as session:
        try:
            result = await employment_status.end_due_employments(
                session, today=local_today()
            )
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "end_due_employment_records",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"),
            "end_due_employment_records",
            str(ctx.get("job_id", "")),
            True,
        )
        return result


@monitored(schedule="0 10 * * *", checkin_margin=30, max_runtime=30)
async def run_notification_sweeps(ctx: dict[str, Any]) -> int:
    from src.database import async_session_factory
    from src.notifications import scheduler

    async with async_session_factory() as session:
        try:
            result = await scheduler.run_sweeps(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "run_notification_sweeps",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"),
            "run_notification_sweeps",
            str(ctx.get("job_id", "")),
            True,
        )
        return result


@monitored(schedule="*/5 * * * *", checkin_margin=5, max_runtime=10)
async def run_gms_notification_sweeps(ctx: dict[str, Any]) -> int:
    """Time-based GMS notifications (overdue forecast, expiring warning, missing hour...)."""
    from contextlib import AsyncExitStack

    from src.database import async_session_factory
    from src.eregister import database as register_database
    from src.notifications import gms_sweeps
    from src.wxproducts import database as weather_database
    from src.wxwatch import database as archive_database

    async with AsyncExitStack() as stack, async_session_factory() as session:
        weather = weather_database.create_session()
        register = register_database.create_session()
        archive = archive_database.create_session()
        for source in (weather, register, archive):
            if source is not None:
                await stack.enter_async_context(source)
        try:
            result = await gms_sweeps.run(
                session, weather=weather, register=register, archive=archive
            )
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "run_gms_notification_sweeps",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"),
            "run_gms_notification_sweeps",
            str(ctx.get("job_id", "")),
            True,
        )
        return result


@monitored(schedule="*/5 * * * *", checkin_margin=5, max_runtime=5)
async def check_nhc_failures(ctx: dict[str, Any]) -> int:
    from src.database import async_session_factory
    from src.wxwatch import alerts, database

    archive = database.create_session()
    if archive is None:
        return 0
    async with archive, async_session_factory() as session:
        try:
            result = await alerts.notify_failed_jobs(session=session, archive=archive)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "check_nhc_failures",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "check_nhc_failures", str(ctx.get("job_id", "")), True
        )
        return result


@monitored(schedule="12,42 * * * *", checkin_margin=10, max_runtime=5)
async def check_feed_freshness(ctx: dict[str, Any]) -> int:
    """Tell people when a weather image collector has stopped finishing runs."""
    from src.database import async_session_factory
    from src.wxwatch import alerts, database

    archive = database.create_session()
    if archive is None:
        return 0
    async with archive, async_session_factory() as session:
        try:
            result = await alerts.notify_stale_feeds(session=session, archive=archive)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "check_feed_freshness",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
        await operational_metrics.record_job(
            ctx.get("redis"), "check_feed_freshness", str(ctx.get("job_id", "")), True
        )
        return result


@monitored(schedule="0,15,30,45 * * * *", checkin_margin=5, max_runtime=5)
async def check_alert_outbox(ctx: dict[str, Any]) -> int:
    """Fail loudly when due emails sit unsent, so job metrics show the alert path is stuck."""
    from datetime import timedelta

    from src.database import async_session_factory
    from src.notifications import service as notification_service

    async with async_session_factory() as session:
        stalled = await notification_service.count_stalled_deliveries(
            session, older_than=timedelta(minutes=10)
        )
    healthy = stalled == 0
    await operational_metrics.record_job(
        ctx.get("redis"), "check_alert_outbox", str(ctx.get("job_id", "")), healthy
    )
    if not healthy:
        raise RuntimeError(f"{stalled} notification emails stalled for over 10 minutes")
    return 0


@monitored(schedule="7,22,37,52 * * * *", checkin_margin=5, max_runtime=5)
async def check_cap_job_failures(ctx: dict[str, Any]) -> int:
    """Log an error once per exhausted CAP job (nothing retries it).

    The error is raised only for jobs not reported before (``failure_reported_at``
    in the job result), so a job that stays failed does not repeat it every run.
    The return value is the current exhausted count. Counts and job kinds only: no
    recipients, payloads or error text.
    """
    from datetime import timedelta

    _ = ctx  # arq passes the job context; this check needs none of it

    from src.database import async_session_factory
    from src.utils.datetime import utc_now
    from src.worker import cap_failure_mail, dispatch

    async with async_session_factory() as session:
        jobs = await dispatch.exhausted_jobs(
            session=session,
            max_attempts=worker_settings.CAP_JOB_MAX_ATTEMPTS,
            window=timedelta(days=7),
        )
        if jobs:
            now = utc_now()
            new_jobs = [job for job in jobs if not dispatch.failure_reported(job)]
            if new_jobs:
                logger.error(
                    "CAP jobs failed on every attempt",
                    extra={
                        "count": len(new_jobs),
                        "kinds": sorted({job.kind for job in new_jobs}),
                    },
                )
            # Emails are deduplicated per job and recipient, so queuing for every
            # exhausted job still reaches a recipient configured after the failure.
            await cap_failure_mail.queue_failure_emails(session=session, jobs=jobs)
            for job in new_jobs:
                dispatch.mark_failure_reported(job, at=now)
            await session.commit()
    return len(jobs)


@monitored(schedule="2,17,32,47 * * * *", checkin_margin=5, max_runtime=5)
async def check_outbox_backlog(ctx: dict[str, Any]) -> int:
    """Gauge dead and overdue rows in the platform outbox; warn above the threshold."""
    from datetime import timedelta

    from src.database import async_session_factory
    from src.worker import outbox_health

    stale_after = timedelta(minutes=worker_settings.OUTBOX_STALE_MINUTES)
    dead_window = timedelta(hours=worker_settings.OUTBOX_DEAD_WINDOW_HOURS)
    async with async_session_factory() as session:
        backlogs = [
            await outbox_health.platform_backlog(
                session, stale_after=stale_after, dead_window=dead_window
            )
        ]
    unhealthy = 0
    for backlog in backlogs:
        healthy = await outbox_health.report(
            ctx.get("redis"),
            backlog,
            threshold=worker_settings.OUTBOX_ALERT_THRESHOLD,
        )
        unhealthy += not healthy
    return unhealthy


@monitored(schedule="30 3 * * *", checkin_margin=30, max_runtime=60)
async def purge_expired_data(ctx: dict[str, Any]) -> int:
    """Daily retention purge (contact, data requests, pending subscriptions, comments)."""
    from src.database import async_session_factory
    from src.worker import retention

    async with async_session_factory() as session:
        try:
            result = await retention.purge_expired(session=session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "purge_expired_data",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"), "purge_expired_data", str(ctx.get("job_id", "")), True
    )
    return result.total


async def backfill_erased_contact_copies(ctx: dict[str, Any]) -> dict[str, int]:
    """One-off (enqueued by hand, not a cron): apply erasure's clearing rules to contacts
    erased before they existed (#2028). Idempotent; counts per table are the result.
    See src/contacts/erasure_backfill.py."""
    from src.contacts import erasure_backfill
    from src.database import async_session_factory

    async with async_session_factory() as session:
        result = await erasure_backfill.backfill_erased_copies(session)
    logger.info(
        "backfill_erased_contact_copies job_id=%s counts=%s",
        ctx.get("job_id", ""),
        result.as_dict(),
    )
    return result.as_dict()


@monitored(schedule="20 * * * *", checkin_margin=30, max_runtime=300)
async def sweep_booking_uploads(ctx: dict[str, Any]) -> int:
    """Hourly sweep of unreferenced booking uploads, 24 hours after upload (#1972).

    Removal in Studio is therefore permanent within 25 hours at most; the public
    route stops serving the file sooner (#2014). Batched and idempotent; see
    src/storage/sweep.py."""
    from src.database import async_session_factory
    from src.storage import sweep

    async with async_session_factory() as session:
        try:
            result = await sweep.sweep_unreferenced(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "sweep_booking_uploads",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    if result.objects_failed:
        # Rows are gone but these files are still in storage and still served.
        logger.warning(
            "Booking upload sweep left %s of %s file(s) in storage",
            result.objects_failed,
            result.swept,
            extra={"area": "storage"},
        )
    if result.swept and result.objects_failed == result.swept:
        # Every delete failed: an outage (credentials, reachability), not a bad object.
        await operational_metrics.record_job(
            ctx.get("redis"), "sweep_booking_uploads", str(ctx.get("job_id", "")), False
        )
        raise RuntimeError(
            "Booking upload sweep could not delete any file from storage"
        )
    await operational_metrics.record_job(
        ctx.get("redis"), "sweep_booking_uploads", str(ctx.get("job_id", "")), True
    )
    return result.swept


@monitored(schedule="25 4 * * *", checkin_margin=30, max_runtime=60)
async def purge_superuser_invitations(ctx: dict[str, Any]) -> int:
    """Delete superuser invitations that ended more than 90 days ago (ADR-0059).

    Accepted, revoked and expired rows go; their audit rows stay. Idempotent."""
    from src.auth import superuser_invitation
    from src.database import async_session_factory

    async with async_session_factory() as session:
        try:
            deleted = await superuser_invitation.purge_closed_invitations(session)
            await session.commit()
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "purge_superuser_invitations",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"),
        "purge_superuser_invitations",
        str(ctx.get("job_id", "")),
        True,
    )
    return deleted


@monitored(schedule="50 3 * * *", checkin_margin=30, max_runtime=60)
async def clear_former_staff_personal_details(ctx: dict[str, Any]) -> int:
    """Remove date of birth and address of anonymised former staff past the retention
    period (#1431). Idempotent and batched; logs counts only."""
    from src.database import async_session_factory
    from src.hr import retention

    async with async_session_factory() as session:
        try:
            cleared = await retention.clear_expired_personal_details(session)
        except Exception:
            await operational_metrics.record_job(
                ctx.get("redis"),
                "clear_former_staff_personal_details",
                str(ctx.get("job_id", "")),
                False,
            )
            raise
    await operational_metrics.record_job(
        ctx.get("redis"),
        "clear_former_staff_personal_details",
        str(ctx.get("job_id", "")),
        True,
    )
    return cleared


@monitored(schedule="20 1,7,13,19 * * *", checkin_margin=30, max_runtime=15)
async def fetch_marine_environment(ctx: dict[str, Any]) -> int:
    """Fetch Copernicus Marine series. No-op unless credentials are set."""
    from src.database import async_session_factory
    from src.environmental import service as environmental_service
    from src.environmental.config import environmental_settings

    _ = ctx
    if not environmental_settings.marine_enabled:
        return 0
    async with async_session_factory() as session:
        stored = await environmental_service.refresh_marine(session)
    await operational_metrics.record_feed_success(ctx.get("redis"), "copernicus_marine")
    return stored


@monitored(schedule="30 10,22 * * *", checkin_margin=30, max_runtime=30)
async def fetch_air_environment(ctx: dict[str, Any]) -> int:
    """Fetch CAMS UV and dust series. No-op unless ADS credentials are set."""
    from src.database import async_session_factory
    from src.environmental import service as environmental_service
    from src.environmental.config import environmental_settings

    _ = ctx
    if not environmental_settings.air_enabled:
        return 0
    async with async_session_factory() as session:
        stored = await environmental_service.refresh_air(session)
    await operational_metrics.record_feed_success(ctx.get("redis"), "copernicus_cams")
    return stored


@monitored(schedule="7,37 * * * *", checkin_margin=10, max_runtime=5)
async def crosscheck_awc_metars(ctx: dict[str, Any]) -> int:
    """Advisory METAR cross-check against the Aviation Weather Center (#2424).

    Quiet on failure: the fetch is recorded in awc_fetch_failure, never alerted.
    """
    from src.eregister import crosscheck
    from src.eregister import database as register_database

    try:
        register = register_database.create_session()
        if register is None:
            return 0
        async with register:
            return await crosscheck.run(register=register, redis=ctx.get("redis"))
    except Exception as exc:  # advisory: never fail the job or alert (#2424)
        logger.info(
            "AWC METAR cross-check job skipped",
            extra={"area": "worker", "error_type": type(exc).__name__},
        )
        return 0


@monitored(
    schedule=f"{guidance_settings.POLL_MINUTE} * * * *",
    checkin_margin=10,
    max_runtime=60,
)
async def fetch_model_guidance(ctx: dict[str, Any]) -> dict[str, str]:
    """Store the newest ECMWF/GFS runs not yet held. No-op unless enabled."""
    from src.database import async_session_factory
    from src.models_guidance import ingest
    from src.models_guidance.config import guidance_settings

    if not guidance_settings.ENABLED:
        return {}
    outcomes = await ingest.refresh_all(async_session_factory)
    healthy = "error" not in outcomes.values()
    await operational_metrics.record_job(
        ctx.get("redis"),
        "fetch_model_guidance",
        str(ctx.get("job_id", "")),
        healthy,
    )
    if healthy:
        await operational_metrics.record_feed_success(
            ctx.get("redis"), "model_guidance"
        )
    return outcomes


# Jobs that domain manifests contribute (ADR-0031 step 5), with their schedules.
_DOMAIN_JOBS = worker_jobs()


def __getattr__(name: str) -> Any:
    """Keep manifest jobs reachable as ``src.worker.main.<job>`` (tests, arq)."""
    for function, _ in globals().get("_DOMAIN_JOBS", ()):
        if function.__name__ == name:
            return function
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


class WorkerSettings:
    # Bound heartbeat staleness and prevent another worker masking this one.
    health_check_interval = 30
    health_check_key = f"grenmet:worker:{gethostname()}:health"
    redis_settings = RedisSettings.from_dsn(worker_settings.redis_dsn)
    on_startup = startup
    functions = [
        process_cap_jobs,
        ingest_cap_feeds,
        expire_cap_alerts,
        send_notification_emails,
        send_outbound_emails,
        drain_outbox,
        enqueue_booking_reminders,
        enqueue_event_reminders,
        refresh_external_calendars,
        expire_unpaid_bookings,
        expire_pending_bookings,
        complete_finished_bookings,
        sweep_booking_waitlist,
        backfill_booking_references,
        evaluate_paused_businesses,
        expire_unpaid_event_orders,
        backfill_event_buyer_contacts,
        backfill_cap_webhook_secrets,
        reconcile_provider_refunds,
        send_wis2_publications,
        run_notification_sweeps,
        run_gms_notification_sweeps,
        send_invoice_reminders,
        end_due_employment_records,
        send_daily_newsletter,
        release_social_posts,
        purge_expired_data,
        sweep_booking_uploads,
        backfill_erased_contact_copies,
        purge_superuser_invitations,
        clear_former_staff_personal_details,
        check_nhc_failures,
        check_feed_freshness,
        check_alert_outbox,
        check_cap_job_failures,
        check_outbox_backlog,
        fetch_marine_environment,
        fetch_air_environment,
        fetch_model_guidance,
        crosscheck_awc_metars,
        # Jobs listed in domain manifests (ADR-0031).
        *(function for function, _ in _DOMAIN_JOBS),
    ]
    # A poll/ingest run must not hang a worker slot; retries of the cron function
    # itself are pointless because the durable outbox already tracks per-job
    # attempts and backoff, so keep arq-level tries at 1.
    job_timeout = 300
    max_tries = 1
    # On SIGTERM (a deploy) let running jobs finish for up to 45 s before
    # cancelling them. The worker's compose stop_grace_period is 60 s, which
    # leaves time to shut down (tests/test_runtime_limits.py checks the margin).
    job_completion_wait = 45
    cron_jobs = [
        # Drain the CAP publish outbox every CAP_JOB_POLL_SECONDS (default 10s).
        cron(
            process_cap_jobs,
            second=set(range(0, 60, worker_settings.CAP_JOB_POLL_SECONDS)),
            run_at_startup=True,
        ),
        # Expire published warnings whose every info block has ended, every 5 minutes.
        cron(expire_cap_alerts, minute=set(range(0, 60, 5)), run_at_startup=False),
        # Poll external CAP feeds every 5 minutes.
        cron(
            ingest_cap_feeds,
            minute=set(range(0, 60, 5)),
            run_at_startup=False,
        ),
        # Drain the notification email outbox every 30 seconds.
        cron(send_notification_emails, second={0, 30}, run_at_startup=True),
        # Drain the public-flow email outbox (subscriptions, contact) too.
        cron(send_outbound_emails, second={15, 45}, run_at_startup=True),
        # Platform outbox (ADR-0026): emails and other side effects, offset so the
        # email worker (seconds 15 and 45) sends what this run queues.
        cron(drain_outbox, second={10, 40}, run_at_startup=False),
        # Booking reminders (24 hours ahead), hourly; one per booking.
        cron(enqueue_booking_reminders, minute={7}, run_at_startup=False),
        # Event reminders (events starting in 23-24 hours), hourly; one per member
        # and event start time.
        cron(enqueue_event_reminders, minute={12}, run_at_startup=False),
        # External ICS calendars (#1977): busy time of each provider, every 15 minutes.
        cron(refresh_external_calendars, minute={3, 18, 33, 48}, run_at_startup=False),
        # Unpaid deposit holds (each booking's snapshot of deposit_hold_minutes, else
        # BOOKINGS_DEPOSIT_HOLD_MINUTES) are cancelled, every 5 minutes.
        cron(
            expire_unpaid_bookings,
            minute=set(range(2, 60, 5)),
            run_at_startup=False,
        ),
        # Booking requests the business did not confirm in time expire (the
        # profile's pending_expiry_hours, or at the start), every 5 minutes.
        cron(
            expire_pending_bookings,
            minute=set(range(4, 60, 5)),
            run_at_startup=False,
        ),
        # Confirmed bookings that ended 48 hours ago are closed as completed, hourly.
        cron(complete_finished_bookings, minute={27}, run_at_startup=False),
        # Waitlist entries past their date expire, closed ones are purged (#2054).
        cron(sweep_booking_waitlist, minute={37}, run_at_startup=False),
        # Bookings without a reference (old-release inserts during a deploy), hourly.
        cron(backfill_booking_references, minute={40}, run_at_startup=False),
        # Businesses whose trial and subscription ran out are paused, or resumed, daily
        # (ADR-0066; only acts while BOOKINGS_ACCESS_FOLLOWS_SUBSCRIPTION is on).
        cron(evaluate_paused_businesses, hour={5}, minute={17}, run_at_startup=False),
        # Unpaid paid-tier orders (EVENTS_ORDER_HOLD_MINUTES, default 30) are
        # cancelled and their stock released, every 5 minutes.
        cron(
            expire_unpaid_event_orders,
            minute=set(range(3, 60, 5)),
            run_at_startup=False,
        ),
        # eRegister observations queued for wis2box (retries live on the row).
        # Stripe refunds beyond a webhook's ten-refund list (#869), daily 00:40 Grenada.
        cron(
            backfill_event_buyer_contacts,
            minute=set(range(0, 60, 10)),
            run_at_startup=False,
        ),
        # Plain CAP webhook secrets sealed in batches (#2112); a no-op once none remain.
        cron(
            backfill_cap_webhook_secrets,
            minute=set(range(3, 60, 10)),
            run_at_startup=False,
        ),
        cron(reconcile_provider_refunds, hour=4, minute=40, run_at_startup=False),
        cron(send_wis2_publications, second={20, 50}, run_at_startup=False),
        # Daily reminders (expiries, overdue approvals) at 06:00 Grenada (UTC-4).
        cron(run_notification_sweeps, hour=10, minute=0, run_at_startup=False),
        # GMS time-based notifications every 5 minutes: forecast overdue (15 minutes
        # late), warning expiring, missing hourly observation (from 15 minutes past),
        # failed sends, queries and new NHC products. Idempotent per item.
        cron(
            run_gms_notification_sweeps,
            minute=set(range(0, 60, 5)),
            run_at_startup=False,
        ),
        # Invoice payment reminders at 07:00 Grenada (UTC-4); idempotent per stage.
        cron(send_invoice_reminders, hour=11, minute=0, run_at_startup=False),
        # Employment past its last day ends (roles with it), 00:10 Grenada (UTC-4);
        # idempotent. Access already stops on the date through the read-time gate.
        cron(end_due_employment_records, hour=4, minute=10, run_at_startup=False),
        # Daily climate newsletter at 07:30 Grenada (UTC-4, no daylight saving);
        # no-op until NEWSLETTER_DIGEST_ENABLED is set. Idempotent per day.
        cron(send_daily_newsletter, hour=11, minute=30, run_at_startup=False),
        # Social posts due now go to the platform outbox every minute (second 0), so
        # drain_outbox (seconds 10 and 40) sends them. Dry run until live posting exists.
        cron(release_social_posts, run_at_startup=False),
        # Retention purge, 03:30 UTC (23:30 Grenada); idempotent and batched.
        cron(purge_expired_data, hour=3, minute=30, run_at_startup=False),
        # Unreferenced booking uploads, hourly at :20 (#1972); see src/storage/sweep.py.
        cron(sweep_booking_uploads, minute=20, run_at_startup=False),
        # Superuser invitations ended over 90 days ago, 04:25 UTC (00:25 Grenada).
        cron(purge_superuser_invitations, hour=4, minute=25, run_at_startup=False),
        # Former staff date of birth and address, 6 years after employment ends
        # (#1431), 03:50 UTC; idempotent and batched.
        cron(
            clear_former_staff_personal_details,
            hour=3,
            minute=50,
            run_at_startup=False,
        ),
        # NHC job failures every 5 minutes; the 1-hour window stops repeat messages.
        cron(check_nhc_failures, minute=set(range(0, 60, 5)), run_at_startup=False),
        # Quiet weather image collectors, twice an hour; one message a day per source.
        cron(check_feed_freshness, minute={12, 42}, run_at_startup=False),
        # Is the email outbox draining? Every 15 minutes.
        cron(check_alert_outbox, minute={0, 15, 30, 45}, run_at_startup=False),
        # CAP jobs that used all their attempts (logged as an error for Sentry).
        cron(check_cap_job_failures, minute={7, 22, 37, 52}, run_at_startup=False),
        # Dead and overdue rows in the platform outbox, every 15 minutes.
        cron(check_outbox_backlog, minute={2, 17, 32, 47}, run_at_startup=False),
        # Copernicus Marine analysis/forecast, every 6 hours; no-op without credentials.
        cron(
            fetch_marine_environment,
            hour={1, 7, 13, 19},
            minute=20,
            run_at_startup=False,
            timeout=900,
        ),
        # CAMS runs (00/12 UTC) are published about 10 hours later. ADS requests
        # queue, so allow a long job timeout.
        cron(
            fetch_air_environment,
            hour={10, 22},
            minute=30,
            run_at_startup=False,
            timeout=1800,
        ),
        # Model guidance (ECMWF IFS/AIFS, NOAA GFS point series): hourly check,
        # fetches only runs not stored yet; no-op unless MODELS_GUIDANCE_ENABLED.
        cron(
            fetch_model_guidance,
            minute={guidance_settings.POLL_MINUTE},
            run_at_startup=False,
            timeout=3600,
        ),
        # Advisory METAR cross-check against the Aviation Weather Center (#2424), at
        # :07 and :37 so it sees each hour's report once AWC has posted it.
        cron(crosscheck_awc_metars, minute={7, 37}, run_at_startup=False, timeout=60),
        # Schedules listed in domain manifests (ADR-0031).
        *(
            cron(function, **job.cron)
            for function, job in _DOMAIN_JOBS
            if job.cron is not None
        ),
    ]


def _check_unique_job_names(functions: list[Any]) -> None:
    """arq keeps one job per name, so a manifest job may not reuse a name."""
    names = [function.__name__ for function in functions]
    duplicates = sorted({name for name in names if names.count(name) > 1})
    if duplicates:
        raise ValueError(f"worker job names used twice: {duplicates}")


_check_unique_job_names(WorkerSettings.functions)
