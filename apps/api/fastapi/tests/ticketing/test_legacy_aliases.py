"""Retired ``/printix`` paths (issue #2851): hidden aliases of the ticketing routes.

Every alias runs the same handler as its ticketing path. Checks: each alias has a
live successor, is absent from OpenAPI, answers like its successor and carries the
Deprecation, Sunset and Link headers. A holder of only the retired ``printix.manage``
key is refused on every admin alias and on the ticketing path.
"""

import uuid
from typing import Any

import httpx
import pytest
from fastapi.routing import APIRoute, iter_route_contexts
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import service as auth_service
from src.main import app
from src.ticketing import constants
from src.ticketing.legacy_routes import SUNSET
from src.utils.datetime import utc_now
from tests.factories import assign_role, make_role_with_permission, make_user

from .support import bearer, make_event, make_pairing, make_ticket

pytestmark = pytest.mark.usefixtures("db_async")

API = "/api/v1"
RETIRED = f"{API}/printix/"
LIVE = f"{API}/ticketing/"


def _routes(prefix: str) -> list[tuple[str, str]]:
    """(method, path) for every route under ``prefix``, including hidden aliases.

    Routes sit behind include_router wrappers, so walk them with iter_route_contexts.
    """
    found: list[tuple[str, str]] = []
    for context in iter_route_contexts(app.routes):
        path = context.path_format
        route = context.original_route
        if (
            not isinstance(route, APIRoute)
            or path is None
            or not path.startswith(prefix)
        ):
            continue
        found.extend((method, path) for method in sorted(route.methods))
    return found


def _fill(path: str) -> str:
    """Give every path parameter a fresh uuid: an unknown id, never a crash."""
    while "{" in path:
        start = path.index("{")
        end = path.index("}", start)
        path = path[:start] + str(uuid.uuid4()) + path[end + 1 :]
    return path


def _retired_aliases(area: str) -> list[tuple[str, str, str]]:
    """(method, retired path, live path) for every retired route under one area."""
    live = set(_routes(LIVE + area))
    found = []
    for method, path in _routes(RETIRED + area):
        successor = path.replace("/printix/", "/ticketing/", 1)
        assert (method, successor) in live, (method, path)
        found.append((method, path, successor))
    return found


async def _stale_key_headers(db: AsyncSession) -> dict[str, str]:
    """A signed-in non-superuser whose only Ticketing permission is the retired key."""
    user = await make_user(db)
    role, _ = await make_role_with_permission(db, "printix.manage")
    await assign_role(db, user=user, role=role)
    stored, _ = await auth_service.create_session(
        session=db,
        user=user,
        app_name=None,
        enforce_approval=False,
        mfa_verified_at=utc_now(),
    )
    token, _ = auth_service.issue_access_token_for_user(user=user, db_session=stored)
    return {"Authorization": f"Bearer {token}"}


def test_every_retired_route_has_a_live_successor() -> None:
    live = set(_routes(LIVE))
    retired = _routes(RETIRED)
    assert retired, "the retired /printix routes are not mounted"
    for method, path in retired:
        assert (method, path.replace("/printix/", "/ticketing/", 1)) in live, path


def test_retired_routes_are_hidden_from_openapi() -> None:
    assert not [path for path in app.openapi()["paths"] if "/printix/" in path]


@pytest.mark.parametrize(
    ("method", "retired", "live"),
    _retired_aliases("admin/") + _retired_aliases("org/") + _retired_aliases("me/"),
)
async def test_stale_printix_key_alone_is_refused_on_every_retired_route(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    method: str,
    retired: str,
    live: str,
) -> None:
    """A holder of only the retired key gets no handler, on the alias or the live path."""
    headers = await _stale_key_headers(db_async)
    body = {} if method in {"POST", "PUT", "PATCH"} else None
    old = await async_client.request(method, _fill(retired), headers=headers, json=body)
    new = await async_client.request(method, _fill(live), headers=headers, json=body)
    assert old.status_code >= 400, (method, retired, old.status_code)
    assert old.status_code == new.status_code, (method, retired)


async def test_alternating_scanner_paths_share_one_per_pairing_budget(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The retired and live scanner paths draw on the same per-pairing scan cap."""
    monkeypatch.setattr(constants, "SCANS_PER_WINDOW", 3)
    event = await make_event(db_async)
    for index in range(5):
        await make_ticket(db_async, event, f"{index:03d}", barcode=f"ALT-{index}")
    _, secret = await make_pairing(db_async, event)
    paths = [f"{RETIRED}public/admissions", f"{LIVE}public/admissions"]

    statuses = []
    for index in range(3):
        response = await async_client.post(
            paths[index % 2], headers=bearer(secret), json={"value": f"ALT-{index}"}
        )
        statuses.append(response.status_code)
    assert statuses == [200, 200, 200]

    for path in paths:
        response = await async_client.post(
            path, headers=bearer(secret), json={"value": "ALT-4"}
        )
        assert response.status_code == 429, path


async def test_alias_answers_like_its_live_path_and_carries_the_headers(
    async_client: httpx.AsyncClient,
    mfa_admin: Any,
) -> None:
    _, headers = await mfa_admin()
    live = await async_client.get(f"{LIVE}admin/events", headers=headers)
    alias = await async_client.get(f"{RETIRED}admin/events", headers=headers)

    assert live.status_code == alias.status_code == 200
    assert alias.json() == live.json()
    assert "Deprecation" not in live.headers
    assert alias.headers["Deprecation"] == "true"
    assert alias.headers["Sunset"] == SUNSET
    assert alias.headers["Link"] == f'<{LIVE}admin/events>; rel="successor-version"'
