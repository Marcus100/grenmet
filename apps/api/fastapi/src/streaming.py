"""Give database connections back before a long response body is sent (#2599).

A session from a ``yield`` dependency (``SessionDep``, ``ImageSession`` and the
other per-database sessions) is closed only after the whole response has been
sent. For a streamed or file response that keeps a pool connection for as long
as the client takes to download, and a few slow downloads drain the pool.

A route that sends such a body finishes its database work first, then calls
``release_before_streaming`` with every session the request opened, and only
then returns the response. Sign-in and permission dependencies have already run
by then, so a refusal is still a whole error response. Declare ``SessionDep`` on
the route to reach the session the sign-in dependency used: FastAPI hands every
dependency of one request the same session.

``tests/test_api_conventions.py`` holds each route with a streamed body to this.
"""

from sqlalchemy.ext.asyncio import AsyncSession


async def release_before_streaming(*sessions: AsyncSession) -> None:
    """Close each session so its connection is back in the pool before the body.

    Closing rolls back whatever is not committed, exactly as the end of the
    request would, so commit audit and other writes before calling this. The
    session stays usable: a later statement takes a new connection, which is
    what this call exists to avoid, so do not read from it while streaming.

    Every session is closed even when closing one of them fails; the failure is
    raised once the rest are closed, so the route answers with an error and no
    connection waits for the end of the request.
    """
    if not sessions:
        return
    first, *rest = sessions
    try:
        await first.close()
    finally:
        await release_before_streaming(*rest)
