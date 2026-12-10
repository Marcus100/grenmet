"""GMS products export (#2906 slice 3): permission, range, formats, audit."""

import csv
import io
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import AuditEntry
from src.auth.config import auth_settings
from src.auth.utils import create_access_token
from src.wxproducts import export
from tests.factories import make_role_with_permission, make_user
from tests.wxproducts.test_authoring import weather_sessions as weather_sessions

URL = "/api/v1/wxproducts/export"
START = datetime(2026, 10, 1, tzinfo=UTC)
END = datetime(2026, 11, 1, tzinfo=UTC)
CSV_HEADER = [
    "product_id",
    "kind",
    "issued_at",
    "revision",
    "action",
    "published_at",
    "forecaster",
    "fields",
]


def params(**extra: str) -> dict[str, str]:
    return {"start": START.isoformat(), "end": END.isoformat(), **extra}


async def _headers(db: AsyncSession, *keys: str) -> dict[str, str]:
    user = await make_user(db)
    if keys:
        role, _ = await make_role_with_permission(db, *keys)
        user.roles = [role]
        await db.commit()
    token = create_access_token(
        user.id,
        expires_delta=timedelta(minutes=auth_settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    )
    return {"Authorization": f"Bearer {token}"}


async def _seed(sessions, *, count: int = 3) -> None:
    async with sessions() as session:
        for index in range(count):
            product = uuid4()
            await session.execute(
                text(
                    "INSERT INTO authored_products (id, kind, draft, revision)"
                    " VALUES (:id, 'marine-forecast', '{}', 2)"
                ),
                {"id": product},
            )
            for revision, action, name in (
                (1, "draft", "Draft Person"),
                (2, "publish", "Duty Forecaster" if index else "a@example.test"),
            ):
                await session.execute(
                    text(
                        "INSERT INTO authored_product_revisions"
                        " (product_id, revision, action, content, actor_id, actor_name,"
                        "  change_summary, created_at)"
                        " VALUES (:p, :r, :a, CAST(:c AS jsonb), 'secret-id', :n, '',"
                        "  :at)"
                    ),
                    {
                        "p": product,
                        "r": revision,
                        "a": action,
                        "c": json.dumps(
                            {"values": {"issuedAt": "2026-10-05T05:00", "wind": "E 15"}}
                        ),
                        "n": name,
                        "at": START + timedelta(days=index + 1),
                    },
                )
        # One publication outside the range.
        late = uuid4()
        await session.execute(
            text(
                "INSERT INTO authored_products (id, kind, draft, revision)"
                " VALUES (:id, 'marine-forecast', '{}', 1)"
            ),
            {"id": late},
        )
        await session.execute(
            text(
                "INSERT INTO authored_product_revisions (product_id, revision, action,"
                " content, actor_id, actor_name, change_summary, created_at)"
                " VALUES (:p, 1, 'publish', '{\"values\": {}}', 'x', 'Late', '', :at)"
            ),
            {"p": late, "at": END + timedelta(days=1)},
        )
        await session.commit()


@pytest.fixture
def batch_sessions(weather_sessions, monkeypatch):
    @asynccontextmanager
    async def one():
        async with weather_sessions() as session:
            yield session

    monkeypatch.setattr(export, "batch_session", one)
    return weather_sessions


async def test_no_key_is_refused(async_client, db_async, batch_sessions):
    headers = await _headers(db_async)
    response = await async_client.get(URL, params=params(), headers=headers)
    assert response.status_code == 403


async def test_range_over_366_days_is_422(async_client, db_async, batch_sessions):
    headers = await _headers(db_async, "wxproducts.export")
    response = await async_client.get(
        URL,
        params={
            "start": START.isoformat(),
            "end": (START + timedelta(days=367)).isoformat(),
        },
        headers=headers,
    )
    assert response.status_code == 422
    reversed_range = await async_client.get(
        URL,
        params={"start": END.isoformat(), "end": START.isoformat()},
        headers=headers,
    )
    assert reversed_range.status_code == 422


async def test_csv_header_and_rows_are_stable(async_client, db_async, batch_sessions):
    await _seed(batch_sessions)
    headers = await _headers(db_async, "wxproducts.export")
    response = await async_client.get(URL, params=params(), headers=headers)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    rows = list(csv.reader(io.StringIO(response.text)))
    assert rows[0] == CSV_HEADER
    assert len(rows) == 1 + 3
    body = response.text
    assert "secret-id" not in body
    assert "a@example.test" not in body
    assert "Draft Person" not in body
    assert "Late" not in body
    assert "Duty Forecaster" in body


async def test_json_has_the_same_rows_as_csv(async_client, db_async, batch_sessions):
    await _seed(batch_sessions, count=4)
    headers = await _headers(db_async, "wxproducts.export")
    as_csv = await async_client.get(URL, params=params(format="csv"), headers=headers)
    as_json = await async_client.get(URL, params=params(format="json"), headers=headers)
    csv_rows = list(csv.reader(io.StringIO(as_csv.text)))[1:]
    json_rows = as_json.json()
    assert len(csv_rows) == len(json_rows) == 4
    assert list(json_rows[0]) == CSV_HEADER
    assert json_rows[0]["fields"]["wind"] == "E 15"


async def test_each_export_writes_one_audit_row(async_client, db_async, batch_sessions):
    await _seed(batch_sessions)
    headers = await _headers(db_async, "wxproducts.export")
    before = len(
        (
            await db_async.scalars(
                select(AuditEntry).where(AuditEntry.entity_type == "gms_export")
            )
        ).all()
    )
    await async_client.get(URL, params=params(), headers=headers)
    db_async.expire_all()
    rows = (
        await db_async.scalars(
            select(AuditEntry).where(AuditEntry.entity_type == "gms_export")
        )
    ).all()
    assert len(rows) == before + 1
    entry = rows[-1]
    assert entry.entity_id == "wxproducts" and entry.actor_user_id is not None
    assert {c["field"]: c["new"] for c in entry.changes}["rows"] == 3
    # A refused export leaves none.
    await async_client.get(URL, params=params(), headers=await _headers(db_async))
    db_async.expire_all()
    assert (
        len(
            (
                await db_async.scalars(
                    select(AuditEntry).where(AuditEntry.entity_type == "gms_export")
                )
            ).all()
        )
        == before + 1
    )


def test_gms_lead_holds_the_export_keys():
    from src.auth.permissions import LATE_BUNDLE_KEYS

    assert ("gms-lead", "wxproducts.export") in LATE_BUNDLE_KEYS
