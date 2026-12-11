"""Customer notes behind their own organisation keys (#3424 B7). RED until built.

Customer notes are open to any signed-in member today (``BookingsOrgMember``). The
decision: two keys, ``bookings.notes.read`` and ``bookings.notes.write``. Both sit in the
default member bundle and in the admin bundle, so nobody loses access on rollout. An
organisation admin can later remove them from a member's role; then that member is
refused (403) instead of reaching the notes.

The bundle name ``bookings-member`` is the proposal in the PR body; the builder declares
it. Until then the grant assertion fails with a message naming the bundle. The refusal
test fails today because the notes routes do not check a key at all.
"""

import uuid
from typing import Any

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations import role_bundles
from tests.bookings.test_studio_action_keys import _grant, _setup
from tests.organisations.support import headers_for

API = "/api/v1/bookings"
CUSTOMER = uuid.UUID(int=7)
DEFAULT_MEMBER_BUNDLE = "bookings-member"
NOTES = f"{API}/org/customers/{CUSTOMER}/notes"
HISTORY = f"{API}/org/customers/{CUSTOMER}/notes/history"
NOTE_BODY = {"staffNotes": "Prefers the window chair"}


async def _read(client: httpx.AsyncClient, user: Any, organisation_id: str) -> int:
    response = await client.get(NOTES, headers=headers_for(user, organisation_id))
    return response.status_code


async def _write(client: httpx.AsyncClient, user: Any, organisation_id: str) -> int:
    response = await client.put(
        NOTES, json=NOTE_BODY, headers=headers_for(user, organisation_id)
    )
    return response.status_code


async def test_a_member_with_the_default_bundle_can_read_the_notes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup = await _setup(db_async)
    await _grant(
        db_async, setup["org"], setup["owner"], setup["member"], DEFAULT_MEMBER_BUNDLE
    )
    status = await _read(async_client, setup["member"], setup["org"].id)
    assert status not in (401, 403), status


async def test_a_member_with_the_default_bundle_can_write_the_notes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup = await _setup(db_async)
    await _grant(
        db_async, setup["org"], setup["owner"], setup["member"], DEFAULT_MEMBER_BUNDLE
    )
    status = await _write(async_client, setup["member"], setup["org"].id)
    assert status not in (401, 403), status


def test_the_default_bundle_holds_both_notes_keys() -> None:
    assert DEFAULT_MEMBER_BUNDLE in role_bundles.ROLE_BUNDLES, (
        f"no role bundle {DEFAULT_MEMBER_BUNDLE!r}: the builder declares it"
    )
    keys = role_bundles.ROLE_BUNDLES[DEFAULT_MEMBER_BUNDLE]
    assert {"bookings.notes.read", "bookings.notes.write"} <= keys


async def test_a_member_whose_notes_keys_are_removed_is_refused_read_and_write(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    # Removing the keys means the member's role no longer carries them: a plain member
    # with no grant stands in for that state.
    setup = await _setup(db_async)
    read = await _read(async_client, setup["member"], setup["org"].id)
    write = await _write(async_client, setup["member"], setup["org"].id)
    assert read == 403, "notes read without bookings.notes.read"
    assert write == 403, "notes write without bookings.notes.write"


async def test_a_member_whose_notes_keys_are_removed_is_refused_history(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup = await _setup(db_async)
    response = await async_client.get(
        HISTORY, headers=headers_for(setup["member"], setup["org"].id)
    )
    assert response.status_code == 403, "notes history without bookings.notes.read"


async def test_an_admin_keeps_the_notes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup = await _setup(db_async)
    assert await _read(async_client, setup["admin"], setup["org"].id) not in (401, 403)
    assert await _write(async_client, setup["admin"], setup["org"].id) not in (401, 403)


async def test_another_organisations_member_cannot_read_the_notes(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup = await _setup(db_async)
    status = await _read(async_client, setup["other_admin"], setup["org"].id)
    assert status in (403, 404)
