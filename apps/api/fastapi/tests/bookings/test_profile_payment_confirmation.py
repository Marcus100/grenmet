"""Changing where deposits go needs a fresh "Confirm it's you" (#3618).

``PUT /org/profile`` that would change a payment field (``changes_payment_settings``)
needs the key (#3600) and a proof on the request's own session within
``AUTH_STEP_UP_MAX_AGE_MINUTES``. Public fields and re-sent unchanged values do not.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import service as auth_service
from src.auth.config import auth_settings
from src.auth.models import User
from tests.bookings.test_profile_payment_settings_key import SENSITIVE_CHANGES, _body
from tests.bookings.test_setup_action_keys import _setup

pytestmark = pytest.mark.real_payment_confirmation

PROFILE = "/api/v1/bookings/org/profile"


async def _studio_session(
    db: AsyncSession, user: User, org_id: str, *, confirmed_ago: timedelta | None
) -> dict[str, str]:
    """A Bookings app session; ``confirmed_ago`` stamps its "Confirm it's you"."""
    db_session, _ = await auth_service.create_session(
        session=db,
        user=user,
        client_type="web",
        app_name="bookings",
        enforce_approval=False,
    )
    if confirmed_ago is not None:
        db_session.identity_confirmed_at = datetime.now(UTC) - confirmed_ago
        db.add(db_session)
        await db.commit()
    token, _ = auth_service.issue_access_token_for_user(
        user=user,
        expires_delta=auth_service.get_session_access_token_expires_delta(),
        db_session=db_session,
    )
    return {"Authorization": f"Bearer {token}", "X-Barrels-Organisation": org_id}


async def _create_profile(
    client: httpx.AsyncClient, setup: dict[str, Any], body: dict[str, Any]
) -> None:
    headers = await _studio_session(
        setup["_db"], setup["admin"], setup["org"].id, confirmed_ago=timedelta(0)
    )
    response = await client.put(PROFILE, headers=headers, json=body)
    assert response.status_code == 200, response.text


async def _studio(db: AsyncSession, client: httpx.AsyncClient):
    setup = await _setup(db)
    setup["_db"] = db
    body = _body()
    await _create_profile(client, setup, body)
    return setup, body


@pytest.mark.parametrize("field", list(SENSITIVE_CHANGES))
async def test_an_unconfirmed_session_cannot_change_a_payment_field(
    async_client: httpx.AsyncClient, db_async: AsyncSession, field: str
) -> None:
    setup, body = await _studio(db_async, async_client)
    headers = await _studio_session(
        db_async, setup["admin"], setup["org"].id, confirmed_ago=None
    )
    response = await async_client.put(
        PROFILE, headers=headers, json=body | SENSITIVE_CHANGES[field]
    )
    assert response.status_code == 403, field
    assert response.json()["code"] == "recent_sign_in_required"


async def test_a_confirmed_session_changes_a_payment_field(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup, body = await _studio(db_async, async_client)
    headers = await _studio_session(
        db_async, setup["admin"], setup["org"].id, confirmed_ago=timedelta(minutes=1)
    )
    response = await async_client.put(
        PROFILE, headers=headers, json=body | {"notify_email": "owner@example.com"}
    )
    assert response.status_code == 200, response.text


async def test_a_stale_confirmation_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup, body = await _studio(db_async, async_client)
    stale = timedelta(minutes=auth_settings.AUTH_STEP_UP_MAX_AGE_MINUTES + 1)
    headers = await _studio_session(
        db_async, setup["admin"], setup["org"].id, confirmed_ago=stale
    )
    response = await async_client.put(
        PROFILE, headers=headers, json=body | {"notify_email": "owner@example.com"}
    )
    assert response.status_code == 403
    assert response.json()["code"] == "recent_sign_in_required"


async def test_a_token_without_a_session_is_refused(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    from tests.organisations.support import headers_for

    setup, body = await _studio(db_async, async_client)
    response = await async_client.put(
        PROFILE,
        headers=headers_for(setup["admin"], setup["org"].id),
        json=body | {"notify_email": "owner@example.com"},
    )
    assert response.status_code == 403
    assert response.json()["code"] == "recent_sign_in_required"


async def test_public_fields_and_unchanged_values_need_no_confirmation(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    setup, body = await _studio(db_async, async_client)
    headers = await _studio_session(
        db_async, setup["admin"], setup["org"].id, confirmed_ago=None
    )
    response = await async_client.put(
        PROFILE,
        headers=headers,
        json=body | {"display_name": f"Renamed {uuid.uuid4().hex[:4]}"},
    )
    assert response.status_code == 200, response.text


async def test_a_confirmation_does_not_replace_the_key(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    from tests.bookings.test_setup_action_keys import _grant

    setup, body = await _studio(db_async, async_client)
    await _grant(
        db_async,
        setup["org"],
        setup["owner"],
        setup["member"],
        "bookings-profile-update",
    )
    headers = await _studio_session(
        db_async, setup["member"], setup["org"].id, confirmed_ago=timedelta(0)
    )
    response = await async_client.put(
        PROFILE, headers=headers, json=body | {"notify_email": "owner@example.com"}
    )
    assert response.status_code == 403
    assert response.json().get("code") != "recent_sign_in_required"
