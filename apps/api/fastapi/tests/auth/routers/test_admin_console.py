"""Admin-zone roles, role grants and people (ADR-0070 step 1, issue #2274)."""

import uuid

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.audit.models import AuditEntry
from src.auth.models import Role, UserRoleAssignment, UserRoleLink
from src.auth.permissions import (
    ALL_PERMISSION_KEYS,
    DEFAULT_ROLES,
    seed_permissions_and_roles_async,
)
from src.feature_flags import service as flag_service
from src.feature_flags.keys import ADMIN_CONSOLE_ROLES
from src.feature_flags.schemas import FeatureFlagAudience, FeatureFlagCreate
from src.organisations.models import MembershipRole
from tests.factories import make_user
from tests.organisations.support import headers_for, make_org

pytestmark = pytest.mark.mfa_step_up_gate

BASE = "/api/v1/auth/admin"


@pytest.fixture(autouse=True)
async def _seeded(db_async: AsyncSession) -> None:
    await seed_permissions_and_roles_async(db_async)


@pytest.fixture(autouse=True)
def _fresh_cache():
    flag_service.clear_cache()
    yield
    flag_service.clear_cache()


async def _flag_on(db: AsyncSession, actor) -> None:
    await flag_service.create_flag(
        db,
        actor,
        FeatureFlagCreate(
            key=ADMIN_CONSOLE_ROLES,
            enabled=True,
            audience=FeatureFlagAudience(everyone=True),
            success_metric="Console staff can look people up without being superusers",
        ),
    )
    await db.commit()
    flag_service.clear_cache()


async def _console_staff(db: AsyncSession, role_name: str = "console-staff"):
    user = await make_user(db)
    role = await db.scalar(select(Role).where(Role.name == role_name))
    assert role is not None
    db.add(UserRoleLink(user_id=user.id, role_id=role.id))
    await db.commit()
    return headers_for(user)


async def _plain_superuser(db: AsyncSession) -> dict[str, str]:
    """A superuser with no authenticator: passes the superuser check, not MFA."""
    return headers_for(await make_user(db, superuser=True))


# Seeds ---------------------------------------------------------------------


async def test_console_roles_are_seeded_and_held_by_nobody(
    db_async: AsyncSession,
) -> None:
    for name in ("console-developer", "console-staff", "console-admin"):
        role = await db_async.scalar(select(Role).where(Role.name == name))
        assert role is not None
        keys = {p.key for p in await _perms(db_async, role)}
        assert keys == set(DEFAULT_ROLES[name][1]) <= ALL_PERMISSION_KEYS
        assert "app.barrels-admin.access" in keys
        held = await db_async.scalar(
            select(UserRoleLink.user_id).where(UserRoleLink.role_id == role.id)
        )
        assert held is None


async def _perms(db: AsyncSession, role: Role):
    await db.refresh(role, attribute_names=["permissions"])
    return role.permissions


# Roles ---------------------------------------------------------------------


async def test_roles_read_superuser_only(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    _, headers = await mfa_admin()
    resp = await async_client.get(f"{BASE}/roles", headers=headers)
    assert resp.status_code == 200
    names = {r["name"] for r in resp.json()["data"]}
    assert {"console-staff", "console-admin", "console-developer"} <= names
    staff = next(r for r in resp.json()["data"] if r["name"] == "console-staff")
    assert "user.read.all" in staff["permission_keys"] and staff["holder_count"] == 0
    role_id = staff["id"]
    assert (
        await async_client.get(f"{BASE}/roles/{role_id}", headers=headers)
    ).status_code == 200
    # Not even a flag-on key holder reads role definitions.
    await _flag_on(db_async, await make_user(db_async, superuser=True))
    holder = await _console_staff(db_async)
    assert (await async_client.get(f"{BASE}/roles", headers=holder)).status_code == 403
    assert (
        await async_client.get(f"{BASE}/roles/{role_id}", headers=holder)
    ).status_code == 403


async def test_roles_pagination(async_client: httpx.AsyncClient, mfa_admin) -> None:
    _, headers = await mfa_admin()
    page = (
        await async_client.get(f"{BASE}/roles?size=2&page=2", headers=headers)
    ).json()
    assert page["size"] == 2 and len(page["data"]) == 2 and page["count"] > 4


async def test_role_writes_need_mfa_superuser_and_are_audited(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    body = {"name": f"role-{uuid.uuid4().hex[:6]}", "description": "x"}
    plain = await _plain_superuser(db_async)
    normal = headers_for(await make_user(db_async))
    for headers in (plain, normal):
        assert (
            await async_client.post(f"{BASE}/roles", headers=headers, json=body)
        ).status_code == 403
    admin, headers = await mfa_admin()
    admin_id = admin.id
    created = await async_client.post(f"{BASE}/roles", headers=headers, json=body)
    assert created.status_code == 201, created.text
    role_id = created.json()["id"]
    assert (
        await async_client.patch(
            f"{BASE}/roles/{role_id}", headers=plain, json={"description": "y"}
        )
    ).status_code == 403
    patched = await async_client.patch(
        f"{BASE}/roles/{role_id}", headers=headers, json={"description": "y"}
    )
    assert patched.status_code == 200 and patched.json()["description"] == "y"
    assert (
        await async_client.delete(f"{BASE}/roles/{role_id}", headers=plain)
    ).status_code == 403
    assert (
        await async_client.delete(f"{BASE}/roles/{role_id}", headers=headers)
    ).status_code == 204
    assert (
        await async_client.delete(f"{BASE}/roles/{role_id}", headers=headers)
    ).status_code == 404
    actions = set(
        await db_async.scalars(
            select(AuditEntry.action).where(AuditEntry.actor_user_id == admin_id)
        )
    )
    assert {"role_create", "role_update", "role_delete"} <= actions


async def test_role_in_use_cannot_be_deleted(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    _, headers = await mfa_admin()
    target = await make_user(db_async)
    role = (
        await async_client.post(
            f"{BASE}/roles",
            headers=headers,
            json={"name": f"held-{uuid.uuid4().hex[:6]}"},
        )
    ).json()
    url = f"{BASE}/people/{target.id}/roles/{role['id']}"
    assert (await async_client.put(url, headers=headers)).status_code == 200
    assert (
        await async_client.delete(f"{BASE}/roles/{role['id']}", headers=headers)
    ).status_code == 400


# Plain role links ------------------------------------------------------------


async def test_role_link_grant_revoke_needs_mfa_and_is_audited(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    target = await make_user(db_async)
    target_id = target.id
    role = await db_async.scalar(select(Role).where(Role.name == "console-staff"))
    role_id = role.id
    url = f"{BASE}/people/{target_id}/roles/{role_id}"
    plain = await _plain_superuser(db_async)
    assert (await async_client.put(url, headers=plain)).status_code == 403
    assert (await async_client.put(url, headers=headers_for(target))).status_code == 403
    admin, headers = await mfa_admin()
    admin_id = admin.id
    assert (await async_client.put(url, headers=headers)).json()["granted"] is True
    assert (
        await async_client.put(url, headers=headers)
    ).status_code == 200  # idempotent
    assert await db_async.get(UserRoleLink, (target_id, role_id)) is not None
    assert (await async_client.delete(url, headers=plain)).status_code == 403
    assert (await async_client.delete(url, headers=headers)).json()["granted"] is False
    db_async.expire_all()
    assert await db_async.get(UserRoleLink, (target_id, role_id)) is None
    actions = list(
        await db_async.scalars(
            select(AuditEntry.action).where(
                AuditEntry.actor_user_id == admin_id,
                AuditEntry.entity_id == str(target_id),
            )
        )
    )
    assert actions.count("role_grant") == 1 and actions.count("role_revoke") == 1
    missing = f"{BASE}/people/{uuid.uuid4()}/roles/{role_id}"
    assert (await async_client.put(missing, headers=headers)).status_code == 404


# Role assignments -----------------------------------------------------------


async def test_role_assignments_grant_list_revoke(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    from src.hr.models import Organisation

    org = await db_async.scalar(select(Organisation))
    assert org is not None
    target = await make_user(db_async)
    role = await db_async.scalar(select(Role).where(Role.name == "staff"))
    body = {
        "user_id": str(target.id),
        "role_id": str(role.id),
        "organisation_id": org.id,
    }
    plain = await _plain_superuser(db_async)
    assert (
        await async_client.post(f"{BASE}/role-assignments", headers=plain, json=body)
    ).status_code == 403
    assert (
        await async_client.get(
            f"{BASE}/role-assignments?user_id={target.id}", headers=headers_for(target)
        )
    ).status_code == 403
    _, headers = await mfa_admin()
    created = await async_client.post(
        f"{BASE}/role-assignments", headers=headers, json=body
    )
    assert created.status_code == 201, created.text
    listed = await async_client.get(
        f"{BASE}/role-assignments?user_id={target.id}", headers=plain
    )
    assert listed.status_code == 200 and listed.json()["count"] == 1
    other = await async_client.get(
        f"{BASE}/role-assignments?user_id={uuid.uuid4()}", headers=plain
    )
    assert other.json()["count"] == 0
    aid = created.json()["id"]
    assert (
        await async_client.delete(f"{BASE}/role-assignments/{aid}", headers=plain)
    ).status_code == 403
    assert (
        await async_client.delete(f"{BASE}/role-assignments/{aid}", headers=headers)
    ).status_code == 204
    assert (
        await async_client.delete(f"{BASE}/role-assignments/{aid}", headers=headers)
    ).status_code == 404


# People ---------------------------------------------------------------------


async def test_people_flag_off_superuser_only(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    holder = await _console_staff(db_async)
    assert (await async_client.get(f"{BASE}/people", headers=holder)).status_code == 403
    assert (
        await async_client.get(
            f"{BASE}/people", headers=headers_for(await make_user(db_async))
        )
    ).status_code == 403
    superuser = await _plain_superuser(db_async)
    assert (
        await async_client.get(f"{BASE}/people", headers=superuser)
    ).status_code == 200
    assert (await async_client.get(f"{BASE}/people")).status_code == 401


async def test_people_flag_on_admits_key_holders_only(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    await _flag_on(db_async, await make_user(db_async, superuser=True))
    holder = await _console_staff(db_async)
    assert (await async_client.get(f"{BASE}/people", headers=holder)).status_code == 200
    # console-developer lacks user.read.all.
    dev = await _console_staff(db_async, "console-developer")
    assert (await async_client.get(f"{BASE}/people", headers=dev)).status_code == 403
    assert (
        await async_client.get(
            f"{BASE}/people", headers=headers_for(await make_user(db_async))
        )
    ).status_code == 403
    superuser = await _plain_superuser(db_async)
    assert (
        await async_client.get(f"{BASE}/people", headers=superuser)
    ).status_code == 200


async def test_people_search_pagination_and_fields(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    superuser = await _plain_superuser(db_async)
    tag = uuid.uuid4().hex[:8]
    users = [
        await make_user(db_async, email=f"zed{i}.{tag}@example.com") for i in range(3)
    ]
    user_ids = [u.id for u in users]
    org = await make_org(
        db_async, "Zed Salon", members=((users[0], MembershipRole.OWNER),)
    )
    org_id = org.id
    role = await db_async.scalar(select(Role).where(Role.name == "console-staff"))
    db_async.add(UserRoleLink(user_id=user_ids[0], role_id=role.id))
    users[2].is_active = False
    await db_async.commit()

    resp = await async_client.get(f"{BASE}/people?search=ZED0.{tag}", headers=superuser)
    assert resp.status_code == 200
    assert resp.json()["count"] == 1
    page1 = await async_client.get(
        f"{BASE}/people?search={tag}&size=2&page=1", headers=superuser
    )
    page2 = await async_client.get(
        f"{BASE}/people?search={tag}&size=2&page=2", headers=superuser
    )
    assert (
        page1.json()["count"] == 3
        and len(page1.json()["data"]) == 2
        and len(page2.json()["data"]) == 1
    )
    ids = {p["id"] for p in page1.json()["data"]} | {
        p["id"] for p in page2.json()["data"]
    }
    assert ids == {str(i) for i in user_ids}
    by_id = {p["id"]: p for p in [*page1.json()["data"], *page2.json()["data"]]}
    first = by_id[str(user_ids[0])]
    assert (
        first["organisations"][0]["name"] == "Zed Salon"
        and first["organisations"][0]["organisation_id"] == org_id
    )
    assert first["role_names"] == ["console-staff"] and first["status"] == "active"
    assert by_id[str(user_ids[2])]["status"] == "inactive"
    inactive = await async_client.get(
        f"{BASE}/people?search={tag}&status=inactive", headers=superuser
    )
    assert inactive.json()["count"] == 1
    # LIKE wildcards in the search are literal.
    assert (
        await async_client.get(f"{BASE}/people?search=%25", headers=superuser)
    ).json()["count"] == 0
    # Nothing secret leaves.
    text = page1.text
    for forbidden in (
        "hashed_password",
        "totp",
        "mfa_recovery",
        "phone",
        "known_device",
    ):
        assert forbidden not in text


async def test_people_reads_are_audited_without_the_search_text(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    user = await make_user(db_async, superuser=True)
    user_id = user.id
    secret_term = f"findme{uuid.uuid4().hex[:6]}"
    await async_client.get(
        f"{BASE}/people?search={secret_term}", headers=headers_for(user)
    )
    db_async.expire_all()
    entries = list(
        await db_async.scalars(
            select(AuditEntry).where(
                AuditEntry.actor_user_id == user_id, AuditEntry.action == "people_read"
            )
        )
    )
    assert len(entries) == 1
    assert secret_term not in str(entries[0].changes)


async def test_organisation_admin_cannot_read_people(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    owner = await make_user(db_async)
    org = await make_org(db_async, "Salon", members=((owner, MembershipRole.OWNER),))
    headers = headers_for(owner, org.id)
    assert (
        await async_client.get(f"{BASE}/people", headers=headers)
    ).status_code == 403
    await _flag_on(db_async, await make_user(db_async, superuser=True))
    assert (
        await async_client.get(f"{BASE}/people", headers=headers)
    ).status_code == 403


# Atomic audit ---------------------------------------------------------------


class _AuditDown(RuntimeError):
    pass


async def _audit_fails(*_args: object, **_kwargs: object) -> None:
    raise _AuditDown


async def test_failed_audit_write_rolls_the_change_back(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    mfa_admin,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from src.audit import service as audit_service
    from src.hr.models import Organisation

    _, headers = await mfa_admin()
    target = await make_user(db_async)
    target_id = target.id
    org = await db_async.scalar(select(Organisation))
    staff = await db_async.scalar(select(Role).where(Role.name == "staff"))
    console = await db_async.scalar(select(Role).where(Role.name == "console-staff"))
    org_id, staff_id, console_id = org.id, staff.id, console.id
    kept = (
        await async_client.post(
            f"{BASE}/roles",
            headers=headers,
            json={"name": f"keep-{uuid.uuid4().hex[:6]}"},
        )
    ).json()
    assignment = await async_client.post(
        f"{BASE}/role-assignments",
        headers=headers,
        json={
            "user_id": str(target_id),
            "role_id": str(staff_id),
            "organisation_id": org_id,
        },
    )
    assert assignment.status_code == 201
    monkeypatch.setattr(audit_service, "record_change", _audit_fails)
    new_name = f"gone-{uuid.uuid4().hex[:6]}"
    attempts = [
        ("post", f"{BASE}/roles", {"json": {"name": new_name}}),
        ("patch", f"{BASE}/roles/{kept['id']}", {"json": {"description": "changed"}}),
        ("delete", f"{BASE}/roles/{kept['id']}", {}),
        ("put", f"{BASE}/people/{target_id}/roles/{console_id}", {}),
        (
            "post",
            f"{BASE}/role-assignments",
            {
                "json": {
                    "user_id": str(target_id),
                    "role_id": str(console_id),
                    "organisation_id": org_id,
                }
            },
        ),
        ("delete", f"{BASE}/role-assignments/{assignment.json()['id']}", {}),
    ]
    for method, url, kwargs in attempts:
        with pytest.raises(_AuditDown):
            await getattr(async_client, method)(url, headers=headers, **kwargs)
    db_async.expire_all()
    assert await db_async.scalar(select(Role).where(Role.name == new_name)) is None
    still = await db_async.get(Role, uuid.UUID(kept["id"]))
    assert still is not None and still.description != "changed"
    assert await db_async.get(UserRoleLink, (target_id, console_id)) is None
    live = list(
        await db_async.scalars(
            select(UserRoleAssignment.id).where(UserRoleAssignment.user_id == target_id)
        )
    )
    assert [str(i) for i in live] == [assignment.json()["id"]]


async def test_role_audit_records_before_and_after_and_acting_role(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    admin, headers = await mfa_admin()
    admin_id = admin.id
    created = (
        await async_client.post(
            f"{BASE}/roles",
            headers=headers,
            json={"name": "alpha-role", "description": "a"},
        )
    ).json()
    await async_client.patch(
        f"{BASE}/roles/{created['id']}", headers=headers, json={"name": "beta-role"}
    )
    await async_client.delete(f"{BASE}/roles/{created['id']}", headers=headers)
    rows = {
        e.action: {c["field"]: (c["old"], c["new"]) for c in e.changes}
        for e in await db_async.scalars(
            select(AuditEntry).where(AuditEntry.actor_user_id == admin_id)
        )
    }
    assert rows["role_create"]["name"] == (None, "alpha-role")
    assert rows["role_update"] == {
        "acting_as": (None, "superuser"),
        "name": ("alpha-role", "beta-role"),
    }
    assert rows["role_delete"]["name"] == ("beta-role", None)


async def test_holder_count_includes_assignments_and_link_needs_a_live_account(
    async_client: httpx.AsyncClient, db_async: AsyncSession, mfa_admin
) -> None:
    from src.hr.models import Organisation

    _, headers = await mfa_admin()
    target = await make_user(db_async)
    inactive = await make_user(db_async)
    inactive.is_active = False
    unverified = await make_user(db_async, verified=False)
    org = await db_async.scalar(select(Organisation))
    role = await db_async.scalar(select(Role).where(Role.name == "staff"))
    ids = (target.id, inactive.id, unverified.id, org.id, role.id)
    t_id, i_id, u_id, org_id, role_id = ids
    await db_async.commit()
    await async_client.post(
        f"{BASE}/role-assignments",
        headers=headers,
        json={"user_id": str(t_id), "role_id": str(role_id), "organisation_id": org_id},
    )
    shown = (await async_client.get(f"{BASE}/roles/{role_id}", headers=headers)).json()
    assert shown["holder_count"] >= 1
    assert (
        await async_client.put(f"{BASE}/people/{i_id}/roles/{role_id}", headers=headers)
    ).status_code == 400
    assert (
        await async_client.put(f"{BASE}/people/{u_id}/roles/{role_id}", headers=headers)
    ).status_code == 403
