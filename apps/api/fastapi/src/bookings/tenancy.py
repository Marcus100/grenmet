"""The row-level security tenant of a Bookings organisation request (ADR-0071).

``with_tenant`` wraps an organisation dependency (``require_org_app``,
``require_org_permission``, ``org_or_key``): once it has resolved the caller's
organisation, that organisation becomes the tenant of the request's transactions
(``rls.set_tenant``). The request's session is the same object the route gets,
because FastAPI caches ``get_db`` per request. Nothing changes while
``DB_RLS_TENANT_CONTEXT_ENABLED`` is false.
"""

from collections.abc import AsyncGenerator, Awaitable, Callable
from typing import Annotated, Protocol

from fastapi import Depends

from src import rls
from src.dependencies import SessionDep


class _Organisational(Protocol):
    @property
    def organisation_id(self) -> str: ...


def with_tenant[T: _Organisational](
    dependency: Callable[..., Awaitable[T] | AsyncGenerator[T]],
) -> Callable[..., Awaitable[T]]:
    """``dependency``, with its organisation set as the transaction tenant."""

    async def tenant_dependency(
        session: SessionDep, org: Annotated[T, Depends(dependency)]
    ) -> T:
        await rls.set_tenant(session, org.organisation_id)
        return org

    return tenant_dependency
