import httpx
import pytest
from pydantic import SecretStr

from src.auth import modern_service as modern
from src.auth.modern_models import AuthChallenge
from src.exceptions import AppException


@pytest.mark.asyncio
async def test_challenge_is_hashed_purpose_bound_expiring_and_single_use(db_async):
    token = await modern.issue(db_async, "email")
    await db_async.commit()
    row = await db_async.get(AuthChallenge, modern.digest(token))
    assert row.token_hash != token
    with pytest.raises(AppException):
        await modern.consume(db_async, token, "google")
    await modern.consume(db_async, token, "email")
    await db_async.commit()
    with pytest.raises(AppException):
        await modern.consume(db_async, token, "email")
    expired = await modern.issue(db_async, "email", minutes=-1)
    await db_async.commit()
    with pytest.raises(AppException):
        await modern.consume(db_async, expired, "email")


@pytest.mark.asyncio
async def test_google_start_never_exposes_verifier(async_client, db_async, monkeypatch):
    _ = db_async
    monkeypatch.setattr(
        modern.auth_settings, "GOOGLE_CLIENT_ID", "test.apps.googleusercontent.com"
    )
    monkeypatch.setattr(
        modern.auth_settings, "GOOGLE_CLIENT_SECRET", SecretStr("private-client-secret")
    )
    monkeypatch.setattr(
        modern.auth_settings,
        "GOOGLE_REDIRECT_URI",
        "https://auth.example.test/google/callback",
    )
    result = await async_client.post(
        "/api/v1/auth/google/start", json={"browser_binding": "a" * 64}
    )
    assert result.status_code == 200
    url = result.json()["authorization_url"]
    assert "code_challenge_method=S256" in url
    assert "private-client-secret" not in url and "code_verifier=" not in url


@pytest.mark.asyncio
async def test_email_confirmation_verifies_address_once_and_revokes_sessions(
    async_client, db_async
):
    from sqlalchemy import select

    from src.auth import service
    from src.auth.models import Session as LoginSession
    from src.auth.models import User
    from src.auth.utils import get_password_hash

    user = User(
        email="invite@example.test",
        username="invite",
        first_name="Test",
        last_name="Invite",
        hashed_password=get_password_hash("Initial-password-123!"),
        email_verification_required=True,
        password_setup_pending=True,
    )
    db_async.add(user)
    await db_async.commit()
    _, old_session = await service.create_session(
        session=db_async, user=user, client_type="web", app_name="auth"
    )
    token = await modern.issue(
        db_async, "email", user_id=user.id, data={"email": user.email}
    )
    await db_async.commit()
    body = {"token": token, "new_password": "Verified-password-123!"}
    response = await async_client.post("/api/v1/auth/password/setup/confirm", json=body)
    assert response.status_code == 200
    await db_async.refresh(user)
    assert user.email_verified_at and not user.password_setup_pending
    assert (
        not (
            await db_async.execute(
                select(LoginSession).where(LoginSession.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )
    assert (
        await async_client.post("/api/v1/auth/password/setup/confirm", json=body)
    ).status_code == 400
    assert old_session


@pytest.mark.asyncio
@pytest.mark.parametrize("changed,inactive", [(True, False), (False, True)])
async def test_email_proof_rejects_changed_or_disabled_account(
    async_client, db_async, changed, inactive
):
    from src.auth.models import User
    from src.auth.utils import get_password_hash

    user = User(
        email="before@example.test",
        username="before",
        first_name="Test",
        last_name="User",
        hashed_password=get_password_hash("Initial-password-123!"),
    )
    db_async.add(user)
    await db_async.commit()
    token = await modern.issue(
        db_async, "email", user_id=user.id, data={"email": user.email}
    )
    if changed:
        user.email = "after@example.test"
    if inactive:
        user.is_active = False
    db_async.add(user)
    await db_async.commit()
    response = await async_client.post(
        "/api/v1/auth/password/setup/confirm",
        json={"token": token, "new_password": "Verified-password-123!"},
    )
    assert response.status_code == 400
    await db_async.refresh(user)
    assert user.email_verified_at is None


@pytest.mark.asyncio
async def test_linked_google_identity_cannot_verify_changed_email(
    async_client, db_async, monkeypatch
):
    from src.auth.models import User
    from src.auth.modern_models import ExternalIdentity
    from src.auth.utils import get_password_hash

    user = User(
        email="new@example.com",
        username="changed",
        first_name="Test",
        last_name="User",
        hashed_password=get_password_hash("Initial-password-123!"),
    )
    db_async.add(user)
    await db_async.commit()
    db_async.add(
        ExternalIdentity(provider="google", subject="google-subject", user_id=user.id)
    )
    state = await modern.issue(
        db_async,
        "google",
        data={"binding": "a" * 64, "nonce": "nonce", "verifier": "verifier"},
    )
    await db_async.commit()
    monkeypatch.setattr(modern, "google_ready", lambda: None)

    async def claims(*_args):
        return {
            "sub": "google-subject",
            "email": "old@example.com",
            "hd": "example.com",
            "email_verified": True,
            "nonce": "nonce",
        }

    monkeypatch.setattr(modern, "google_claims", claims)
    response = await async_client.post(
        "/api/v1/auth/google/complete",
        json={"state": state, "code": "code", "browser_binding": "a" * 64},
    )
    assert response.status_code == 403
    await db_async.refresh(user)
    assert user.email_verified_at is None


# The web callback (apps/web/auth/src/lib/google-failure.ts, NO_ACCOUNT_DETAIL)
# matches this exact sentence to show the "no account" page. If this text changes,
# change the web constant in the same PR.
NO_ACCOUNT_DETAIL = "Ask your administrator to activate your staff account first."


@pytest.mark.asyncio
async def test_google_without_matching_account_returns_the_pinned_detail(
    async_client, db_async, monkeypatch
):
    state = await modern.issue(
        db_async,
        "google",
        data={"binding": "a" * 64, "nonce": "nonce", "verifier": "verifier"},
    )
    await db_async.commit()
    monkeypatch.setattr(modern, "google_ready", lambda: None)

    async def claims(*_args):
        return {
            "sub": "unknown-google-subject",
            "email": "nobody@example.com",
            "hd": "example.com",
            "email_verified": True,
            "nonce": "nonce",
        }

    monkeypatch.setattr(modern, "google_claims", claims)
    response = await async_client.post(
        "/api/v1/auth/google/complete",
        json={"state": state, "code": "code", "browser_binding": "a" * 64},
    )
    assert response.status_code == 403
    assert response.json()["detail"] == NO_ACCOUNT_DETAIL


@pytest.mark.asyncio
async def test_google_mfa_failure_consumes_login_challenge(async_client, db_async):
    from src.auth.models import User
    from src.auth.utils import get_password_hash

    user = User(
        email="mfa@example.com",
        username="mfa",
        first_name="Test",
        last_name="MFA",
        hashed_password=get_password_hash("Initial-password-123!"),
        totp_enabled=True,
        totp_secret="JBSWY3DPEHPK3PXP",
    )
    db_async.add(user)
    await db_async.commit()
    token = await modern.issue(
        db_async,
        "google-login",
        user_id=user.id,
        data={"subject": "mfa-subject", "email": user.email},
    )
    await db_async.commit()
    response = await async_client.post(
        "/api/v1/auth/google/finish", json={"challenge": token, "totp_code": ""}
    )
    assert response.status_code == 400
    assert await db_async.get(AuthChallenge, modern.digest(token)) is None


@pytest.mark.asyncio
async def test_security_status_never_exposes_session_secrets_and_mfa_cannot_be_reset(
    db_async,
):
    from src.auth import service
    from src.auth.models import User

    user = User(
        email="security@example.com",
        username="security",
        first_name="Security",
        last_name="Test",
        hashed_password="unused",
        totp_enabled=True,
        totp_secret="PRIVATE",
        roles=[],
    )
    db_async.add(user)
    await db_async.commit()
    _, token = await service.create_session(
        session=db_async, user=user, client_type="web", app_name="auth"
    )
    result = await modern.account_security(session=db_async, user=user)
    assert result.totp_enabled and len(result.sessions) == 1
    assert (
        token not in result.model_dump_json()
        and "PRIVATE" not in result.model_dump_json()
    )
    with pytest.raises(AppException):
        await service.begin_totp_setup(session=db_async, user=user)
    assert user.totp_enabled and user.totp_secret == "PRIVATE"


@pytest.mark.asyncio
async def test_security_status_lists_session_device_details(db_async):
    from src.auth import service
    from src.auth.models import User

    user = User(
        email="devices@example.com",
        username="devices",
        first_name="Device",
        last_name="Test",
        hashed_password="unused",
        roles=[],
    )
    db_async.add(user)
    await db_async.commit()
    await service.create_session(
        session=db_async,
        user=user,
        client_type="web",
        app_name="auth",
        user_agent="Mozilla/5.0 (Windows NT 10.0) Chrome/140.0",
        ip_address="203.0.113.7",
    )
    result = await modern.account_security(session=db_async, user=user)
    [listed] = result.sessions
    assert listed.user_agent == "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0"
    assert listed.ip_address == "203.0.113.7"


@pytest.mark.asyncio
async def test_security_status_reports_when_the_password_last_changed(db_async):
    from src.auth import service
    from src.auth.models import User

    user = User(
        email="changed@example.com",
        username="changed",
        first_name="Changed",
        last_name="Test",
        hashed_password="unused",
        roles=[],
    )
    db_async.add(user)
    await db_async.commit()
    before = await modern.account_security(session=db_async, user=user)
    assert before.password_changed_at is None

    await service.set_password(
        session=db_async, user=user, new_password="a-brand-new-password"
    )
    after = await modern.account_security(session=db_async, user=user)
    assert after.password_changed_at is not None


def _mock_google(monkeypatch, handler):
    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        modern.httpx,
        "AsyncClient",
        lambda **kw: real_client(transport=httpx.MockTransport(handler), **kw),
    )
    monkeypatch.setattr(modern.auth_settings, "GOOGLE_CLIENT_ID", "client-id-01")
    monkeypatch.setattr(
        modern.auth_settings, "GOOGLE_CLIENT_SECRET", SecretStr("secret-value-01")
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ({"error": "redirect_uri_mismatch"}, "redirect_uri_mismatch"),
        ({"error": "invalid_client"}, "invalid_client"),
        ({"error": "secret-value-01 leaked@example.com"}, "other"),
        ({"error": 5}, "other"),
    ],
)
async def test_google_token_exchange_failure_logs_only_status_and_enum(
    monkeypatch, caplog, body, expected
):
    _mock_google(monkeypatch, lambda _r: httpx.Response(400, json=body))
    with caplog.at_level("WARNING", logger=modern.logger.name):
        with pytest.raises(httpx.HTTPStatusError):
            await modern.google_claims("auth-code-01", "verifier-01")
    assert [r.getMessage() for r in caplog.records] == [
        f"Google token exchange failed: status=400 error={expected}"
    ]


@pytest.mark.asyncio
async def test_google_certificate_failure_logs_status_and_other_for_non_json(
    monkeypatch, caplog
):
    def handler(request):
        if request.url.path == "/token":
            return httpx.Response(200, json={"id_token": "token-01"})
        return httpx.Response(503, text="secret-value-01 <html>")

    _mock_google(monkeypatch, handler)
    with caplog.at_level("WARNING", logger=modern.logger.name):
        with pytest.raises(httpx.HTTPStatusError):
            await modern.google_claims("auth-code-01", "verifier-01")
    assert [r.getMessage() for r in caplog.records] == [
        "Google certificate fetch failed: status=503 error=other"
    ]
