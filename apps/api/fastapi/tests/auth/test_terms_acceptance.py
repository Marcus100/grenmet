"""Sign-up is the agreement to the Terms and Privacy Notice (#3419)."""

import re
from pathlib import Path

import pytest
from sqlalchemy import select

from src.auth import app_service, terms
from src.auth import modern_service as modern
from src.auth.models import TermsAcceptance, User
from tests.auth.agreed import AGREED

BASE = "/api/v1/auth"
NEW_EMAIL = "agrees@example.com"


@pytest.fixture(autouse=True)
def _fixed_code(monkeypatch):
    monkeypatch.setattr(app_service, "new_code", lambda: "123456")
    monkeypatch.setattr(app_service, "send_email", lambda **_: None)


async def _code_sign_in(async_client, email, start_extra=None):
    await async_client.post(
        f"{BASE}/email-code/start", json={"email": email, **(start_extra or {})}
    )
    return await async_client.post(
        f"{BASE}/email-code/verify", json={"email": email, "code": "123456"}
    )


async def _user(db_async, email) -> User | None:
    return await db_async.scalar(select(User).where(User.email == email))


async def _rows(db_async, user_id) -> list[TermsAcceptance]:
    db_async.expire_all()
    return list(
        await db_async.scalars(
            select(TermsAcceptance).where(TermsAcceptance.user_id == user_id)
        )
    )


@pytest.mark.asyncio
async def test_email_sign_up_without_agreement_is_refused_and_creates_nothing(
    async_client, db_async
):
    refused = await _code_sign_in(async_client, NEW_EMAIL)
    assert refused.status_code == 400
    assert refused.json()["detail"] == terms.NOT_AGREED_DETAIL
    assert await _user(db_async, NEW_EMAIL) is None
    # The code was not spent: it is still the missing agreement that refuses, not
    # a wrong or used-up code.
    again = await async_client.post(
        f"{BASE}/email-code/verify", json={"email": NEW_EMAIL, "code": "123456"}
    )
    assert again.json()["detail"] == terms.NOT_AGREED_DETAIL


@pytest.mark.asyncio
async def test_email_sign_up_with_an_old_version_is_refused(async_client, db_async):
    refused = await _code_sign_in(
        async_client,
        NEW_EMAIL,
        {"terms_version": "2020-01-01", "privacy_version": AGREED["privacy_version"]},
    )
    assert refused.status_code == 400
    assert refused.json()["detail"] == terms.STALE_DETAIL
    assert await _user(db_async, NEW_EMAIL) is None


@pytest.mark.asyncio
async def test_email_sign_up_records_versions_and_time(async_client, db_async):
    response = await _code_sign_in(async_client, NEW_EMAIL, AGREED)
    assert response.status_code == 200, response.text
    user = await _user(db_async, NEW_EMAIL)
    assert user is not None
    rows = await _rows(db_async, user.id)
    assert len(rows) == 1
    assert rows[0].terms_version == terms.CURRENT_TERMS_VERSION
    assert rows[0].privacy_version == terms.CURRENT_PRIVACY_VERSION
    assert rows[0].source == terms.SOURCE_SIGN_UP
    assert rows[0].accepted_at is not None
    headers = {"Authorization": f"Bearer {response.json()['access_token']}"}
    status = await async_client.get(f"{BASE}/users/me/terms", headers=headers)
    assert status.status_code == 200
    assert status.json()["needs_acceptance"] is False


@pytest.mark.asyncio
async def test_google_sign_up_without_agreement_is_refused(
    async_client, db_async, monkeypatch
):
    from tests.auth.test_modern_auth import _google_complete, _users_with_email

    email = "google-no-agree@example.org"
    refused = await _google_complete(
        async_client,
        db_async,
        monkeypatch,
        {"sub": "no-agree-sub", "email": email},
        agreed=False,
    )
    assert refused.status_code == 400
    assert refused.json()["detail"] == terms.NOT_AGREED_DETAIL
    assert await _users_with_email(db_async, email) == []


@pytest.mark.asyncio
async def test_google_sign_up_records_the_agreement(
    async_client, db_async, monkeypatch
):
    from tests.auth.test_modern_auth import _google_complete

    email = "google-agrees@example.org"
    response = await _google_complete(
        async_client, db_async, monkeypatch, {"sub": "agree-sub", "email": email}
    )
    assert response.status_code == 200
    user = await _user(db_async, email)
    assert user is not None
    assert [row.source for row in await _rows(db_async, user.id)] == [
        terms.SOURCE_SIGN_UP
    ]


@pytest.mark.asyncio
async def test_google_start_keeps_the_versions_for_the_callback(
    async_client, db_async, monkeypatch
):
    monkeypatch.setattr(modern, "google_ready", lambda: None)
    monkeypatch.setattr(modern.auth_settings, "GOOGLE_CLIENT_ID", "id.example.test")
    monkeypatch.setattr(modern.auth_settings, "GOOGLE_REDIRECT_URI", "https://x/cb")
    started = await async_client.post(
        f"{BASE}/google/start", json={"browser_binding": "a" * 64, **AGREED}
    )
    assert started.status_code == 200
    state = re.search(r"state=([^&]+)", started.json()["authorization_url"])
    assert state is not None
    challenge = await modern.peek(db_async, state.group(1), "google")
    assert challenge.data["terms_version"] == terms.CURRENT_TERMS_VERSION
    assert challenge.data["privacy_version"] == terms.CURRENT_PRIVACY_VERSION


@pytest.mark.asyncio
async def test_a_new_version_shows_the_agree_screen_once(
    async_client, db_async, monkeypatch
):
    response = await _code_sign_in(async_client, NEW_EMAIL, AGREED)
    headers = {"Authorization": f"Bearer {response.json()['access_token']}"}
    monkeypatch.setattr(terms, "CURRENT_TERMS_VERSION", "2027-01-15")

    status = await async_client.get(f"{BASE}/users/me/terms", headers=headers)
    assert status.json()["needs_acceptance"] is True
    assert status.json()["accepted_terms_version"] == AGREED["terms_version"]

    # An old page still showing the previous version cannot agree to the new one.
    stale = await async_client.post(
        f"{BASE}/users/me/terms", json=AGREED, headers=headers
    )
    assert stale.status_code == 409

    shown = {
        "terms_version": "2027-01-15",
        "privacy_version": AGREED["privacy_version"],
    }
    accepted = await async_client.post(
        f"{BASE}/users/me/terms", json=shown, headers=headers
    )
    assert accepted.status_code == 200
    assert accepted.json()["needs_acceptance"] is False
    again = await async_client.post(
        f"{BASE}/users/me/terms", json=shown, headers=headers
    )
    assert again.status_code == 200
    user = await _user(db_async, NEW_EMAIL)
    assert user is not None
    rows = await _rows(db_async, user.id)
    # Sign-up row plus one re-accept row; agreeing twice added nothing.
    assert sorted(row.source for row in rows) == [
        terms.SOURCE_RE_ACCEPT,
        terms.SOURCE_SIGN_UP,
    ]


@pytest.mark.asyncio
async def test_an_account_with_no_record_needs_to_agree(async_client, db_async):
    response = await _code_sign_in(async_client, NEW_EMAIL, AGREED)
    headers = {"Authorization": f"Bearer {response.json()['access_token']}"}
    user = await _user(db_async, NEW_EMAIL)
    assert user is not None
    for row in await _rows(db_async, user.id):
        await db_async.delete(row)
    await db_async.commit()
    status = await async_client.get(f"{BASE}/users/me/terms", headers=headers)
    assert status.json()["needs_acceptance"] is True
    assert status.json()["accepted_at"] is None


@pytest.mark.asyncio
async def test_the_terms_routes_need_a_signed_in_account(async_client):
    assert (await async_client.get(f"{BASE}/users/me/terms")).status_code == 401
    assert (
        await async_client.post(f"{BASE}/users/me/terms", json=AGREED)
    ).status_code == 401


def test_web_versions_match_the_api() -> None:
    web = Path(__file__).parents[5] / "apps/web/auth/src/lib/terms.ts"
    text = web.read_text()
    terms_match = re.search(r'TERMS_VERSION = "([^"]+)"', text)
    privacy_match = re.search(r'PRIVACY_VERSION = "([^"]+)"', text)
    assert terms_match and terms_match.group(1) == terms.CURRENT_TERMS_VERSION
    assert privacy_match and privacy_match.group(1) == terms.CURRENT_PRIVACY_VERSION
