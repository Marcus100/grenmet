"""Register export (#2906 slice 3): permission, range, formats, audit."""

import csv
import io
import json
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import AuditEntry
from src.auth.browser import get_browser_or_token_user
from src.auth.config import auth_settings
from src.auth.utils import create_access_token
from src.eregister import export
from src.eregister.dependencies import get_session
from src.main import app
from tests import test_eregister_send as send_tests
from tests.factories import make_role_with_permission, make_user
from tests.test_eregister_send import register_exec

send_client = send_tests.send_client

URL = "/api/v1/eregister/export"
START = datetime(2026, 10, 1, tzinfo=UTC)
END = datetime(2026, 11, 1, tzinfo=UTC)
CSV_HEADER = [
    "id",
    "station_id",
    "station_name",
    "kind",
    "observed_at",
    "state",
    "reviewed_at",
    "fields",
]


def params(**extra: str) -> dict[str, str]:
    return {"start": START.isoformat(), "end": END.isoformat(), **extra}


@pytest.fixture
def batches(monkeypatch):
    @asynccontextmanager
    async def one():
        async with asynccontextmanager(app.dependency_overrides[get_session])() as s:
            yield s

    monkeypatch.setattr(export, "batch_session", one)


async def _seed(count: int = 3, station: str = "78958") -> None:
    for index in range(count):
        await register_exec(
            "INSERT INTO register_observations (id, station_id, kind, observed_at,"
            " body, state, actor_id) VALUES (:id, :station, 'SYNOP', :at,"
            " CAST(:body AS jsonb), 'accepted', 'secret-id')",
            id=uuid4(),
            station=station,
            at=START + timedelta(hours=index + 1),
            body=json.dumps({"air_temp": "30.0", "observer_initials": "AB"}),
        )
    await register_exec(
        "INSERT INTO register_observations (id, station_id, kind, observed_at, body,"
        " state, actor_id) VALUES (:id, :station, 'SYNOP', :at, CAST('{}' AS jsonb),"
        " 'accepted', 'x')",
        id=uuid4(),
        station=station,
        at=END + timedelta(hours=1),
    )


async def _as_holder(db: AsyncSession, *keys: str) -> dict[str, str]:
    """Drop the superuser override; sign in as a user holding only ``keys``."""
    app.dependency_overrides.pop(get_browser_or_token_user, None)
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


async def _audit_rows(db: AsyncSession) -> list[AuditEntry]:
    db.expire_all()
    return list(
        (
            await db.scalars(
                select(AuditEntry).where(
                    AuditEntry.entity_type == "gms_export",
                    AuditEntry.entity_id == "eregister",
                )
            )
        ).all()
    )


async def test_no_key_is_refused(send_client, db_async, batches):
    client, _ = send_client
    headers = await _as_holder(db_async, "eregister.observe")
    response = await client.get(URL, params=params(), headers=headers)
    assert response.status_code == 403
    assert await _audit_rows(db_async) == []


async def test_range_over_366_days_is_422(send_client, db_async, batches):
    client, _ = send_client
    headers = await _as_holder(db_async, "eregister.export")
    response = await client.get(
        URL,
        params={
            "start": START.isoformat(),
            "end": (START + timedelta(days=367)).isoformat(),
        },
        headers=headers,
    )
    assert response.status_code == 422


async def test_csv_and_json_agree_and_drop_personal_entries(
    send_client, db_async, batches
):
    client, _ = send_client
    await _seed(3)
    headers = await _as_holder(db_async, "eregister.export")
    as_csv = await client.get(URL, params=params(), headers=headers)
    as_json = await client.get(URL, params=params(format="json"), headers=headers)
    assert as_csv.status_code == as_json.status_code == 200
    rows = list(csv.reader(io.StringIO(as_csv.text)))
    assert rows[0] == CSV_HEADER
    assert len(rows) - 1 == len(as_json.json()) == 3
    assert "secret-id" not in as_csv.text + as_json.text
    assert "observer_initials" not in as_csv.text + as_json.text
    assert as_json.json()[0]["fields"] == {"air_temp": "30.0"}


async def test_station_filter_and_one_audit_row_per_export(
    send_client, db_async, batches
):
    client, _ = send_client
    await _seed(2, station="78958")
    await _seed(1, station="78954")
    headers = await _as_holder(db_async, "eregister.export")
    response = await client.get(
        URL, params=params(format="json", station_id="78954"), headers=headers
    )
    assert len(response.json()) == 1
    rows = await _audit_rows(db_async)
    assert len(rows) == 1
    fields = {c["field"]: c["new"] for c in rows[0].changes}
    assert fields["rows"] == 1 and fields["station_id"] == "78954"
    assert rows[0].actor_user_id is not None


def test_gms_lead_holds_the_export_key():
    from src.auth.permissions import LATE_BUNDLE_KEYS

    assert ("gms-lead", "eregister.export") in LATE_BUNDLE_KEYS
