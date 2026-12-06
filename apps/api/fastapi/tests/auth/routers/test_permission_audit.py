"""``POST /auth/permissions`` writes an audit entry with the insert (#2699).

Defining a permission key changes the catalogue roles are built from, so it is on
the record like a role definition: one ``admin_console`` entry, in the same
transaction as the row. The router mounts no PATCH or DELETE permission route.
"""

import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit import service as audit_service
from src.audit.models import AuditEntry
from src.auth.admin_service import AUDIT_ENTITY
from src.auth.models import Permission
from src.auth.routers import permissions as permissions_router

pytestmark = pytest.mark.mfa_step_up_gate

PERMISSIONS = "/api/v1/auth/permissions"


class _AuditDown(RuntimeError):
    pass


async def _audit_fails(*_args: object, **_kwargs: object) -> None:
    raise _AuditDown


async def _entries(db_async: AsyncSession) -> list[AuditEntry]:
    db_async.expire_all()
    return list(
        await db_async.scalars(
            select(AuditEntry).where(AuditEntry.action == "permission_create")
        )
    )


async def test_creating_a_permission_writes_one_entry(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    admin, headers = await mfa_admin()
    admin_id = admin.id
    entity = f"thing{uuid.uuid4().hex[:6]}"

    created = await async_client.post(
        PERMISSIONS,
        headers=headers,
        json={
            "action": "Read",
            "entity": entity,
            "access": "own",
            "description": "Read own things",
        },
    )

    assert created.status_code == 201, created.text
    body = created.json()
    assert body["key"] == f"{entity}.read"
    assert body["description"] == "Read own things"
    entries = await _entries(db_async)
    assert len(entries) == 1
    entry = entries[0]
    assert entry.actor_user_id == admin_id
    assert (entry.entity_type, entry.entity_id) == (AUDIT_ENTITY, body["id"])
    assert (entry.record_type, entry.record_id) == (AUDIT_ENTITY, body["id"])
    assert {c["field"]: (c["old"], c["new"]) for c in entry.changes} == {
        "acting_as": (None, "superuser"),
        "key": (None, f"{entity}.read"),
        "description": (None, "Read own things"),
        "action": (None, "Read"),
        "entity": (None, entity),
        "access": (None, "own"),
    }
    assert not any(c["sensitive"] for c in entry.changes)


async def test_a_permission_and_its_entry_roll_back_together(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    mfa_admin,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _, headers = await mfa_admin()
    key = f"thing{uuid.uuid4().hex[:6]}.read"
    monkeypatch.setattr(audit_service, "record_change", _audit_fails)

    with pytest.raises(_AuditDown):
        await async_client.post(
            PERMISSIONS,
            headers=headers,
            json={"key": key, "action": "read", "entity": "thing", "access": "own"},
        )

    db_async.expire_all()
    assert (
        await db_async.scalar(select(Permission.id).where(Permission.key == key))
    ) is None
    assert await _entries(db_async) == []


async def test_a_duplicate_key_is_409_and_writes_no_second_entry(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    _, headers = await mfa_admin()
    body = {
        "key": f"thing{uuid.uuid4().hex[:6]}.read",
        "action": "read",
        "entity": "thing",
        "access": "own",
    }

    first = await async_client.post(PERMISSIONS, headers=headers, json=body)
    second = await async_client.post(PERMISSIONS, headers=headers, json=body)

    assert [first.status_code, second.status_code] == [201, 409], second.text
    assert len(await _entries(db_async)) == 1


def test_no_permission_route_other_than_create_writes() -> None:
    """A PATCH, PUT or DELETE permission route would need its own audit entry."""
    writes = {
        (method, route.path)
        for route in permissions_router.router.routes
        for method in getattr(route, "methods", set())
        if method not in {"GET", "HEAD", "OPTIONS"}
    }
    assert writes == {("POST", "/auth/permissions")}
