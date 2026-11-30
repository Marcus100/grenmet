import logging
import uuid

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import User
from src.config import settings

SIGNUP = f"{settings.API_V1_STR}/auth/users/signup"
START = f"{settings.API_V1_STR}/auth/email-code/start"
BODY = {
    "username": "janeperson",
    "password": "password123456",
    "first_name": "A",
    "last_name": "B",
}


async def test_password_signup_is_retired_and_creates_nothing(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    """The retired password sign-up never creates an account (#958)."""
    response = await async_client.post(
        SIGNUP, json={**BODY, "email": "pollo@listo.com"}
    )
    assert response.status_code == 200
    count = await db_async.scalar(
        select(func.count()).select_from(User).where(User.email == "pollo@listo.com")
    )
    assert count == 0


async def test_retired_signup_replies_exactly_like_code_start(
    async_client: httpx.AsyncClient, db_async: AsyncSession
) -> None:
    """No enumeration oracle: known, unknown and code-start replies are identical."""
    from tests.factories import make_user

    existing = await make_user(db_async, email="known.person@example.com")
    known = await async_client.post(SIGNUP, json={**BODY, "email": existing.email})
    unknown = await async_client.post(
        SIGNUP, json={**BODY, "email": "brand.new@example.com"}
    )
    start = await async_client.post(START, json={"email": "brand.new@example.com"})
    assert known.status_code == unknown.status_code == start.status_code == 200
    assert known.json() == unknown.json() == start.json()


async def test_created_user_is_not_a_500_when_the_welcome_email_fails(
    async_client: httpx.AsyncClient,
    db_async: AsyncSession,
    superuser_token_headers_async: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The account is committed before the welcome email; a provider refusal used to
    answer 500 for an account that already existed (audit 28 Nov 2026)."""
    from src.auth.routers import users
    from src.email_config import email_settings

    address = f"welcome-{uuid.uuid4().hex[:8]}@example.com"
    tried: list[str] = []

    def refuse(**kwargs: object) -> None:
        tried.append(str(kwargs["email_to"]))
        raise RuntimeError(f"provider refused {kwargs['email_to']}")

    monkeypatch.setattr(email_settings, "EMAILS_FROM_EMAIL", "noreply@example.com")
    monkeypatch.setattr(email_settings, "SMTP_HOST", "mailpit")
    monkeypatch.setattr(email_settings, "EMAIL_RENDER_URL", None)
    monkeypatch.setattr(users, "send_email", refuse)
    with caplog.at_level(logging.WARNING, logger="src.auth.routers.users"):
        response = await async_client.post(
            f"{settings.API_V1_STR}/auth/users",
            headers=superuser_token_headers_async,
            json={
                "email": address,
                "username": f"welcome_{uuid.uuid4().hex[:8]}",
                "password": "password123456",
                "first_name": "Wel",
                "last_name": "Come",
            },
        )
    assert response.status_code == 201, response.text
    assert tried == [address]
    count = await db_async.scalar(
        select(func.count()).select_from(User).where(User.email == address)
    )
    assert count == 1
    [record] = [r for r in caplog.records if "Welcome email" in r.getMessage()]
    assert record.__dict__["error_type"] == "RuntimeError"
    assert address not in record.getMessage()
