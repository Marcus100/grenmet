"""#2892: the Janitor phone app's own app-scoped token reaches the cleaner routes.

No auth dependency is overridden: a real minted bearer token goes through
``get_cleaner_user``. The janitorial database is the migrated one from ``api``.
"""

from collections.abc import AsyncGenerator, Callable
from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.browser import get_browser_or_token_user
from src.auth.models import Permission, Role, UserRoleLink
from src.auth.permissions import seed_permissions_and_roles_async
from src.auth.utils import create_access_token
from src.dependencies import get_db
from src.janitorial.dependencies import get_cleaner_user
from src.main import app
from tests.factories import make_user

from .test_portal_api import BASE

ROUTES = (f"{BASE}/me/visits", f"{BASE}/me/problems")


@pytest.fixture
async def real_auth(
    api: Callable[..., httpx.AsyncClient], db_async: AsyncSession
) -> AsyncGenerator[httpx.AsyncClient]:
    """The janitorial database from ``api`` with the real auth dependencies."""
    api()
    for dependency in (get_browser_or_token_user, get_cleaner_user, get_db):
        app.dependency_overrides.pop(dependency, None)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client


async def _member(db: AsyncSession, role: str):
    await seed_permissions_and_roles_async(db)
    user = await make_user(db)
    role_id = await db.scalar(select(Role.id).where(Role.name == role))
    db.add(UserRoleLink(user_id=user.id, role_id=role_id))
    await db.commit()
    return user


def _bearer(user, app_name: str | None) -> dict[str, str]:
    token = create_access_token(user.id, timedelta(minutes=5), app=app_name)
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.parametrize("route", ROUTES)
async def test_a_janitor_app_token_reaches_the_cleaner_routes(
    real_auth: httpx.AsyncClient, db_async: AsyncSession, route: str
) -> None:
    user = await _member(db_async, "janitor-member")
    response = await real_auth.get(route, headers=_bearer(user, "janitor"))
    # Past authentication: the domain's own refusal (not janitorial.work) is a 403.
    assert response.status_code == 403, response.text


@pytest.mark.parametrize("app_name", ["salesbus", "events", "bookings"])
@pytest.mark.parametrize("route", ROUTES)
async def test_another_apps_token_is_refused(
    real_auth: httpx.AsyncClient, db_async: AsyncSession, route: str, app_name: str
) -> None:
    user = await _member(db_async, "janitor-member")
    response = await real_auth.get(route, headers=_bearer(user, app_name))
    assert response.status_code == 401, response.text


@pytest.mark.parametrize("route", ROUTES)
async def test_a_janitor_token_for_a_person_without_access_is_refused(
    real_auth: httpx.AsyncClient, db_async: AsyncSession, route: str
) -> None:
    await seed_permissions_and_roles_async(db_async)
    user = await make_user(db_async)
    response = await real_auth.get(route, headers=_bearer(user, "janitor"))
    assert response.status_code == 401, response.text


@pytest.mark.parametrize("route", ROUTES)
async def test_an_account_token_and_an_invalid_header_behave_as_before(
    real_auth: httpx.AsyncClient, db_async: AsyncSession, route: str
) -> None:
    user = await _member(db_async, "janitor-member")
    account = await real_auth.get(route, headers=_bearer(user, None))
    assert account.status_code == 403, account.text  # authenticated, no janitorial.work
    bad = await real_auth.get(route, headers={"Authorization": "Bearer not-a-token"})
    assert bad.status_code == 401, bad.text
    malformed = await real_auth.get(route, headers={"Authorization": "Basic abc"})
    assert malformed.status_code == 401, malformed.text


async def test_the_janitor_token_carries_the_roles_the_work_permission_needs(
    real_auth: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    """With ``janitorial.work`` held, the request gets as far as the staff record."""
    user = await _member(db_async, "janitor-member")
    permission = await db_async.scalar(
        select(Permission).where(Permission.key == "janitorial.work")
    )
    assert permission is not None
    role = Role(name="cleaner-test-role", permissions=[permission])
    db_async.add(role)
    await db_async.flush()
    db_async.add(UserRoleLink(user_id=user.id, role_id=role.id))
    await db_async.commit()

    response = await real_auth.get(ROUTES[0], headers=_bearer(user, "janitor"))

    assert response.status_code == 403, response.text
    assert "staff" in response.json()["detail"].lower(), response.text
