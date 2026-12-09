"""Row-level security plumbing: the tenant of each transaction (ADR-0071).

Postgres policies on a tenant table compare its ``organisation_id`` with the
transaction setting ``app.organisation_id``. This module sets it, and the explicit
bypass, on the request's session:

- ``set_tenant`` stores the organisation in ``session.info`` and applies it to the
  current transaction with ``set_config(..., true)``, the same as ``SET LOCAL``. It
  never uses a session-level ``SET``: a pooled connection would carry it into the
  next request.
- An ``after_begin`` listener applies the stored values again whenever the session
  starts a transaction, so a router that commits and goes on reading keeps its
  tenant. Commit or rollback ends the setting in Postgres; nothing survives into
  another transaction or another request's checkout of the same connection.
- ``bypass`` is the one way past a policy, for work that is cross-tenant by design
  (a worker job, a public manage link before its booking is known). Each use names a
  ``BypassReason`` and is logged.

Policies fail closed: with neither setting, no row matches. The application
filters stay; this is a second line of defence.

Pilot (#2194): only ``bookings.customer`` and ``bookings.customer_note_version`` have
policies, and Row-level security is not switched on for them in any environment
(that is step 3, an owner decision). ``DB_RLS_TENANT_CONTEXT_ENABLED`` (default false)
turns the setting calls on; while it is false every function here returns at once.
"""

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from enum import Enum
from typing import Any

from sqlalchemy import event, text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, SessionTransaction

from src.config import settings

logger = logging.getLogger(__name__)

#: The transaction setting the policies read for the tenant.
TENANT_SETTING = "app.organisation_id"
#: The transaction setting the policies read for the bypass (``on`` or empty).
BYPASS_SETTING = "app.rls_bypass"

_TENANT_KEY = "rls_organisation_id"
_BYPASS_KEY = "rls_bypass_reason"

_APPLY = text(
    "SELECT set_config('app.organisation_id', :tenant, true), "
    "set_config('app.rls_bypass', :bypass, true)"
)


class BypassReason(str, Enum):
    """Why a transaction may see every tenant's rows. Adding a member is a reviewed
    change: each one is a path the policies cannot protect."""

    #: A scheduled worker job that sweeps every business (reminders, expiry).
    WORKER = "worker"
    #: A public link that names a booking, not a business: the manage link. The
    #: lookup is cross-tenant until the token has been checked.
    PUBLIC_TOKEN = "public_token"
    #: A signed provider webhook that names a payment, not a business.
    WEBHOOK = "webhook"
    #: A Barrels staff screen that lists across businesses.
    ADMIN = "admin"


def enabled() -> bool:
    """Whether the setting calls run (``DB_RLS_TENANT_CONTEXT_ENABLED``)."""
    return settings.DB_RLS_TENANT_CONTEXT_ENABLED


def _params(info: dict[str, Any]) -> dict[str, str]:
    return {
        "tenant": info.get(_TENANT_KEY) or "",
        "bypass": "on" if info.get(_BYPASS_KEY) else "",
    }


@event.listens_for(Session, "after_begin")
def _apply_on_begin(
    session: Session, _transaction: SessionTransaction, connection: Connection
) -> None:
    """Apply the stored tenant and bypass to every transaction the session starts."""
    if session.info.get(_TENANT_KEY) is None and session.info.get(_BYPASS_KEY) is None:
        return
    connection.execute(_APPLY, _params(session.info))


async def _apply_now(session: AsyncSession) -> None:
    """Apply the stored values to the open transaction; with none open, the next
    one gets them from ``_apply_on_begin``."""
    if session.in_transaction():
        await session.execute(_APPLY, _params(session.info))


async def set_tenant(session: AsyncSession, organisation_id: str) -> None:
    """Make ``organisation_id`` the tenant of this session's transactions."""
    if not enabled():
        return
    # Rule: session.info holds only a tenant the transaction took. If the apply
    # fails (database error, cancellation) the previous value is put back at once,
    # without awaiting, so the after_begin hook never re-applies a tenant that was
    # not confirmed; the caller sees the error.
    previous = session.info.get(_TENANT_KEY)
    session.info[_TENANT_KEY] = organisation_id
    try:
        await _apply_now(session)
    except BaseException:
        if previous is None:
            session.info.pop(_TENANT_KEY, None)
        else:
            session.info[_TENANT_KEY] = previous
        raise


def tenant(session: AsyncSession) -> str | None:
    """The tenant ``set_tenant`` stored on this session, if any."""
    value = session.info.get(_TENANT_KEY)
    return value if isinstance(value, str) else None


@asynccontextmanager
async def bypass(session: AsyncSession, reason: BypassReason) -> AsyncIterator[None]:
    """Let the block see every tenant's rows, then restore what was there before.

    Logged with its reason on every use; the audit record is written by the caller
    through ``src.audit.rls_bypass.record_bypass`` (once per job, and only after a
    successful public lookup), not here. A commit inside the block keeps the bypass
    for the next transaction of the block; leaving the block ends it at once.
    """
    if not enabled():
        yield
        return
    if session.in_nested_transaction():
        # Rolling a savepoint back could undo the reset and leave the bypass on in
        # Postgres while session.info says it ended. Not supported: enter before.
        raise RuntimeError("a row-level security bypass cannot start in a savepoint")
    logger.info("Row-level security bypass: %s", reason.value, extra={"area": "rls"})
    previous = session.info.get(_BYPASS_KEY)
    session.info[_BYPASS_KEY] = reason.value
    try:
        # Inside the try: a failed (or cancelled) entry apply must restore the
        # previous state too, or the after_begin hook would re-apply the bypass on
        # every later transaction of this session (fail open).
        await _apply_now(session)
        yield
    except BaseException as error:
        _restore(session, previous)
        # The reset below is best effort. An aborted transaction cannot run it, and a
        # cancelled task must not await: in both cases the rollback that follows ends
        # the transaction-local setting in Postgres anyway, so this fails closed. An
        # error in the cleanup is logged and never replaces the original exception.
        if not isinstance(error, asyncio.CancelledError):
            try:
                await _apply_now(session)
            except Exception:
                logger.warning("Row-level security bypass reset skipped", exc_info=True)
        raise
    _restore(session, previous)
    await _apply_now(session)


class UnsafeConnectingRoleError(RuntimeError):
    """The connecting database login would skip the policies."""


#: The tables the pilot's policies are written for.
PILOT_TABLES = ("customer", "customer_note_version")

_ROLE_CHECK = text(
    "SELECT r.rolsuper, r.rolbypassrls, "
    "EXISTS (SELECT 1 FROM pg_tables t WHERE t.schemaname = 'bookings' "
    "AND t.tablename = ANY(:tables) AND t.tableowner = current_user) AS owns "
    "FROM pg_roles r WHERE r.rolname = current_user"
)


async def check_connecting_role(session: AsyncSession) -> list[str]:
    """Why the connecting login would skip the policies (empty when it would not).

    Looks at ``current_user`` only; ``SET ROLE`` and membership in a ``BYPASSRLS``
    role are not covered (ADR-0071, decision 10).
    """
    row = (await session.execute(_ROLE_CHECK, {"tables": list(PILOT_TABLES)})).one()
    problems = []
    if row.rolsuper:
        problems.append("is a superuser")
    if row.rolbypassrls:
        problems.append("has BYPASSRLS")
    if row.owns:
        problems.append("owns a pilot table")
    return problems


async def verify_connecting_role(session: AsyncSession) -> None:
    """Startup check while the tenant context is on: log an error, and refuse to
    start in staging or production, if the login would skip the policies."""
    if not enabled():
        return
    problems = await check_connecting_role(session)
    if not problems:
        return
    message = "Row-level security would not apply: the database login " + " and ".join(
        problems
    )
    logger.error(message)
    if settings.ENVIRONMENT != "local":
        raise UnsafeConnectingRoleError(message)


def _restore(session: AsyncSession, previous: object) -> None:
    if previous is None:
        session.info.pop(_BYPASS_KEY, None)
    else:
        session.info[_BYPASS_KEY] = previous
