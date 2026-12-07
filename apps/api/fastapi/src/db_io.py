"""Keep external network calls out of open database transactions.

A request that waits on Stripe, S3, Resend or any other host while a transaction is
open holds a pool connection and any row locks for the whole wait, and a slow answer
can run into ``idle_in_transaction_session_timeout`` (issue #2596). The rule: call the
external service before the first write, or commit first, make the call, and record
its result in a second short transaction keyed by an idempotency key.

``end_transaction`` is the commit-first step and ``assert_no_open_transaction`` is the
guard a test's fake client (or a debug build) calls from inside the external call.
"""

from sqlalchemy.ext.asyncio import AsyncSession


async def end_transaction(session: AsyncSession) -> None:
    """Commit and release the session's transaction, locks and connection.

    Call it after the reads and writes that must precede an external call and before
    the call itself. ``expire_on_commit`` is off for the app session, so loaded
    objects stay usable; the next statement begins a fresh transaction (the row-level
    security hook re-applies the tenant). Committing, not rolling back, so writes an
    earlier dependency made in this request (for example an audit actor's stamp) are
    kept, as they would be by the router's own commit."""
    if session.in_transaction():
        await session.commit()


def assert_no_open_transaction(session: AsyncSession) -> None:
    """Raise when ``session`` has a transaction open. Call it where an external
    request is about to be sent, from a test double or a debug check."""
    if session.in_transaction():
        raise AssertionError(
            "external call made inside an open database transaction (#2596)"
        )
