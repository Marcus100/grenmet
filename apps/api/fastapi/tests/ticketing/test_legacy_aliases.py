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
from fastapi.routing import APIRoute
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import service as auth_service
from src.main import app
from src.ticketing.legacy_routes import SUNSET
from src.utils.datetime import utc_now
from tests.factories import assign_role, make_role_with_permission, make_user

pytestmark = pytest.mark.usefixtures("db_async")

API = "/api/v1"
RETIRED = f"{API}/printix/"
LIVE = f"{API}/ticketing/"


def _routes(prefix: str) -> list[tuple[str, str]]:
    """(method, path) for every route under ``prefix``, including hidden aliases."""
    return [
        (method, route.path)
        for route in app.routes
        if isinstance(route, APIRoute) and route.path.startswith(prefix)
        for method in sorted(route.methods)
    ]


def _fill(path: str) -> str:
    """Give every path parameter a fresh uuid: an unknown id, never a crash."""
    while "{" in path:
        start = path.index("{")
        end = path.index("}", start)
        path = path[:start] + str(uuid.uuid4()) + path[end + 1 :]
    return path


def _retired_admin_aliases() -> list[tuple[str, str, str]]:
    """(method, retired path, live path) for every retired admin route."""
    live = {(m, p) for m, p in _routes(LIVE + "admin/")}
    found = []
    for method, path in _routes(RETIRED + "admin/"):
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


@pytest.mark.parametrize(("method", "retired", "live"), _retired_admin_aliases())
async def test_stale_printix_key_alone_is_refused_on_every_admin_route(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    method: str,
    retired: str,
    live: str,
) -> None:
    headers = await _stale_key_headers(db_async)
    for path in (retired, live):
        response = await async_client.request(
            method,
            _fill(path),
            headers=headers,
            json={} if method in {"POST", "PUT", "PATCH"} else None,
        )
        assert response.status_code == 403, (method, path, response.status_code)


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
