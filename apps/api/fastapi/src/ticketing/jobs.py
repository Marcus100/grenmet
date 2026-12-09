"""Worker jobs of the printix domain (listed in ``register.py``).

Task dependencies are imported inside each job: the worker health probe loads
``WorkerSettings`` (and so this module) without them.
"""

from typing import Any

from src import operational_metrics
from src.worker.cron_monitor import monitored


@monitored(schedule="40 3 * * *", checkin_margin=30, max_runtime=60)
async def purge_scan_log(ctx: dict[str, Any]) -> int:
    """Delete scan-log rows of events closed more than 90 days ago (ADR-0060)."""
    from src.database import async_session_factory
    from src.ticketing import service
    from src.utils.datetime import utc_now

    async with async_session_factory() as session:
        deleted = await service.purge_scan_log(session, now=utc_now())
    await operational_metrics.record_job(
        ctx.get("redis"), "purge_scan_log", str(ctx.get("job_id", "")), True
    )
    return deleted


@monitored(
    schedule="* * * * *", checkin_margin=2, max_runtime=15, min_interval_seconds=60
)
async def build_scan_exports(ctx: dict[str, Any]) -> int:
    """Build one queued scans export (#3061), then fail lost builds and delete the
    files of expired exports. One export a run: a build may take ``EXPORT_MAX_SECONDS``
    (600 s) and the job has 900 s. Returns 1 when an export was built."""
    from src.ticketing import scan_exports

    try:
        built = await scan_exports.build_next()
        await scan_exports.fail_stale()
        await scan_exports.expire_files()
    except Exception:
        await operational_metrics.record_job(
            ctx.get("redis"), "build_scan_exports", str(ctx.get("job_id", "")), False
        )
        raise
    await operational_metrics.record_job(
        ctx.get("redis"), "build_scan_exports", str(ctx.get("job_id", "")), True
    )
    return int(built)
