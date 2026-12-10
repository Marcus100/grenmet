"""Only the drafter edits a draft (so a check stays independent); bundles are grantable."""

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.aviationmet.models import AviationWarning
from src.organisations.models import Membership
from tests.aviationmet.test_warning_routes import API, _body, _draft, _world
from tests.organisations.support import headers_for

pytestmark = pytest.mark.asyncio


async def test_someone_else_cannot_rewrite_a_draft_and_check_it(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    world = await _world(db_async)
    draft = await _draft(async_client, world)  # drafted by the forecaster
    url = f"{API}/warnings/{draft['id']}"
    rewritten = await async_client.put(
        url, headers=world.h(world.owner), json=_body(wind_speed_kt=35)
    )
    assert rewritten.status_code == 403, rewritten.text
    stored = await db_async.scalar(
        select(AviationWarning).where(AviationWarning.id == draft["id"])
    )
    assert stored is not None
    await db_async.refresh(stored)
    assert stored.wind_speed_kt == 25
    assert stored.status == "draft"
    # The drafter still edits, and an independent checker still checks.
    own = await async_client.put(
        url, headers=world.h(world.forecaster), json=_body(wind_speed_kt=30)
    )
    assert own.status_code == 200, own.text
    checked = await async_client.post(
        f"{url}/check", headers=world.h(world.checker), json={"revision": 2}
    )
    assert checked.status_code == 200, checked.text


async def test_an_owner_can_grant_the_aviation_met_bundles(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    world = await _world(db_async)
    target = await db_async.scalar(
        select(Membership).where(
            Membership.organisation_id == world.org_id,
            Membership.user_id == world.plain.id,
        )
    )
    assert target is not None
    for role_key in ("aviationmet-forecaster", "aviationmet-checker"):
        granted = await async_client.post(
            f"/api/v1/organisations/org/members/{target.id}/grants",
            json={"role_key": role_key},
            headers=headers_for(world.owner, world.org_id),
        )
        assert granted.status_code in {200, 201}, granted.text


async def test_a_check_is_bound_to_the_revision_the_checker_read(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    world = await _world(db_async)
    draft = await _draft(async_client, world)
    assert draft["revision"] == 1
    url = f"{API}/warnings/{draft['id']}"
    # The drafter edits after the checker read revision 1.
    edited = await async_client.put(
        url, headers=world.h(world.forecaster), json=_body(wind_speed_kt=30)
    )
    assert edited.json()["revision"] == 2
    stale = await async_client.post(
        f"{url}/check", headers=world.h(world.checker), json={"revision": 1}
    )
    assert stale.status_code == 409, stale.text
    stored = await db_async.scalar(
        select(AviationWarning).where(AviationWarning.id == draft["id"])
    )
    assert stored is not None
    await db_async.refresh(stored)
    assert stored.status == "draft"
    assert stored.checked_by is None
    fresh = await async_client.post(
        f"{url}/check", headers=world.h(world.checker), json={"revision": 2}
    )
    assert fresh.status_code == 200, fresh.text
    missing = await async_client.post(f"{url}/check", headers=world.h(world.owner))
    assert missing.status_code == 422
