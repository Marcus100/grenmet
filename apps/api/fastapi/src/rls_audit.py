"""Audit-domain record of a row-level security bypass (ADR-0071, decision 11).

Written through the audit service on the caller's own session, so it commits with
the caller's transaction: no second connection, no write of its own. Callers record
once per job (a worker sweep) or once per successful lookup (a public manage link),
never per attempt, so an unauthenticated flood of junk tokens writes nothing. A
bypass whose transaction is never committed (a read-only request) leaves no row;
the log line in ``rls.bypass`` is the fallback. Names and ids only (reason, job, organisation id when known, request id), no
personal data. Auditing is best effort for a read-only request (no commit, no row);
the error log line in ``rls.bypass`` is the fallback.
"""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from src import rls
from src.audit import service as audit_service
from src.request_context import current_request_id


async def record_bypass(
    session: AsyncSession,
    reason: rls.BypassReason,
    *,
    job: str,
    organisation_id: str | None = None,
) -> None:
    """Add the audit entry for one bypass use to ``session`` (flag off: nothing)."""
    if not rls.enabled():
        return
    await audit_service.record_change(
        session,
        entity_type="rls_bypass",
        entity_id=reason.value,
        record_type="rls_bypass",
        record_id=str(uuid.uuid4()),
        action="bypass",
        changes={
            "reason": (None, reason.value),
            "job": (None, job),
            "request_id": (None, current_request_id()),
        },
        organisation_id=organisation_id,
    )
