"""GMS products export (#2906): published revisions in a date range, as CSV or JSON.

Needs ``wxproducts.export``. Each row is one published revision: product, kind, issue
time, revision, action, when it was published, the forecaster's name and the product
fields. The forecaster id is never exported, and a name that is an email address (the
fallback when a user has no name) is left blank. Batches are read by keyset on the
revision id, each on a session of its own, so a long download holds no connection.
"""

from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from datetime import datetime
from typing import Any

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.utils.export_stream import BATCH_SIZE, ExportFormat, encode

from . import database
from .exceptions import WeatherUnavailable
from .models import AuthoredProduct, ProductRevision

COLUMNS = (
    "product_id",
    "kind",
    "issued_at",
    "revision",
    "action",
    "published_at",
    "forecaster",
    "fields",
)
PUBLISHED = "publish"


def _in_range(start: datetime, end: datetime) -> tuple[ColumnElement[bool], ...]:
    return (
        ProductRevision.action == PUBLISHED,
        ProductRevision.created_at >= start,
        ProductRevision.created_at < end,
    )


async def count(session: AsyncSession, start: datetime, end: datetime) -> int:
    statement = (
        select(func.count()).select_from(ProductRevision).where(*_in_range(start, end))
    )
    return int(await session.scalar(statement) or 0)


@asynccontextmanager
async def _batch_session() -> AsyncIterator[AsyncSession]:
    session = database.create_session()
    if session is None:
        raise WeatherUnavailable()
    async with session:
        yield session


def batch_session() -> AbstractAsyncContextManager[AsyncSession]:
    """One session for one batch (tests replace this)."""
    return _batch_session()


def _row(revision: ProductRevision, kind: str) -> dict[str, Any]:
    fields = revision.content.get("values", {})
    name = revision.actor_name
    return {
        "product_id": str(revision.product_id),
        "kind": kind,
        "issued_at": fields.get("issuedAt") if isinstance(fields, dict) else None,
        "revision": revision.revision,
        "action": revision.action,
        "published_at": revision.created_at,
        "forecaster": "" if "@" in name else name,
        "fields": fields,
    }


async def _batches(
    start: datetime, end: datetime
) -> AsyncIterator[list[dict[str, Any]]]:
    after = 0
    while True:
        async with batch_session() as session:
            rows = (
                await session.execute(
                    select(ProductRevision, AuthoredProduct.kind)
                    .join(
                        AuthoredProduct,
                        ProductRevision.product_id == AuthoredProduct.id,
                    )
                    .where(*_in_range(start, end), ProductRevision.id > after)
                    .order_by(ProductRevision.id)
                    .limit(BATCH_SIZE)
                )
            ).all()
        if not rows:
            return
        after = rows[-1][0].id
        yield [_row(revision, kind) for revision, kind in rows]


def stream(
    start: datetime, end: datetime, export_format: ExportFormat
) -> AsyncIterator[bytes]:
    return encode(_batches(start, end), columns=COLUMNS, export_format=export_format)
