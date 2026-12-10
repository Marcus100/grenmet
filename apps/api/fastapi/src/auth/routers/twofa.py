"""Two-factor authentication (TOTP) enrollment endpoints."""

from fastapi import APIRouter, Request, status

from src.auth import security_proof, service, totp
from src.auth.privileged_mfa import session_id_from_token
from src.auth.schemas import (
    TwoFactorActivatedPublic,
    TwoFactorCodeRequest,
    TwoFactorDisableRequest,
    TwoFactorSetupResponse,
    TwoFactorStatusPublic,
)
from src.dependencies import (
    AccountUser,
    RateLimitedOwnAccountAnyUser,
    SessionDep,
    TokenDep,
)
from src.exceptions import AppException
from src.models import ApiError, Message
from src.openapi_responses import AUTHENTICATED, RateLimitedBody
from src.rate_limit import account_address, limiter

router = APIRouter(prefix="/auth/users/me/security/2fa", tags=["2fa"])

#: Mail-sending and code checks, per account. Setup mails a code to privileged
#: accounts (5 a minute, like email-code start); activation checks a code (10, like
#: email-code verify); disable checks a password and a code (5, like recovery codes).
SETUP_LIMIT = "5/minute"
ACTIVATE_LIMIT = "10/minute"
DISABLE_LIMIT = "5/minute"


@router.get(
    "",
    response_model=TwoFactorStatusPublic,
    summary="Get 2FA status",
    description="Returns whether two-factor authentication is enabled for the current account.",
    responses={**AUTHENTICATED},
)
async def twofa_status(*, current_user: AccountUser) -> TwoFactorStatusPublic:
    return TwoFactorStatusPublic(enabled=current_user.totp_enabled)


@router.post(
    "/setup",
    response_model=TwoFactorSetupResponse,
    summary="Begin 2FA enrollment",
    description="Generate a new TOTP secret and provisioning URI. 2FA is not active "
    "until a code is confirmed via /auth/users/me/security/2fa/activate. For a "
    "privileged account a one-time code is emailed to the account, and activation "
    "needs it as email_code (email_code_required is true).",
    responses={
        **AUTHENTICATED,
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "model": RateLimitedBody,
            "description": "Too many attempts; try again later",
        },
    },
)
@limiter.limit(SETUP_LIMIT, key_func=account_address)
async def twofa_setup(
    *,
    request: Request,
    session: SessionDep,
    current_user: RateLimitedOwnAccountAnyUser,
    token: TokenDep,
) -> TwoFactorSetupResponse:
    _ = request  # the rate limiter reads it
    keep_session_id = session_id_from_token(token)
    secret = await service.begin_totp_setup(
        session=session, user=current_user, keep_session_id=keep_session_id
    )
    return TwoFactorSetupResponse(
        secret=secret,
        provisioning_uri=totp.provisioning_uri(
            secret=secret, account_name=current_user.email
        ),
        email_code_required=await service.enrolment_needs_email_code(
            session=session, user=current_user, keep_session_id=keep_session_id
        ),
    )


@router.post(
    "/activate",
    response_model=TwoFactorActivatedPublic,
    summary="Activate 2FA",
    responses={
        status.HTTP_400_BAD_REQUEST: {
            "model": ApiError,
            "description": "Invalid or expired code",
        },
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "model": RateLimitedBody,
            "description": "Too many attempts; try again later",
        },
    },
    description="Confirms a TOTP code and enables two-factor authentication for the current account. "
    "The first authenticator of a privileged account also needs email_code, the code emailed when setup began. "
    "The reply carries eight recovery codes, shown once and stored only as hashes; a sign-in under ten minutes old is marked two-step verified.",
)
@limiter.limit(ACTIVATE_LIMIT, key_func=account_address)
async def twofa_activate(
    *,
    request: Request,
    session: SessionDep,
    current_user: RateLimitedOwnAccountAnyUser,
    token: TokenDep,
    payload: TwoFactorCodeRequest,
) -> TwoFactorActivatedPublic:
    _ = request  # the rate limiter reads it
    codes = await service.activate_totp_with_codes(
        session=session,
        user=current_user,
        code=payload.code,
        keep_session_id=session_id_from_token(token),
        email_code=payload.email_code,
    )
    if codes is None:
        raise AppException("Invalid or expired 2FA code", status.HTTP_400_BAD_REQUEST)
    return TwoFactorActivatedPublic(enabled=True, recovery_codes=codes)


@router.post(
    "/disable",
    response_model=TwoFactorStatusPublic,
    summary="Disable 2FA",
    description="Disable 2FA after confirming the account password and an authenticator "
    "or recovery code. An account with no password (it signs in with email codes) sends "
    "email_code, the code emailed by POST /auth/users/me/security/2fa/code, instead.",
    responses={
        status.HTTP_400_BAD_REQUEST: {
            "model": ApiError,
            "description": "Incorrect password, emailed code or authenticator code",
        },
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "model": RateLimitedBody,
            "description": "Too many attempts; try again later",
        },
    },
)
@limiter.limit(DISABLE_LIMIT, key_func=account_address)
async def twofa_disable(
    *,
    request: Request,
    session: SessionDep,
    current_user: RateLimitedOwnAccountAnyUser,
    payload: TwoFactorDisableRequest,
) -> TwoFactorStatusPublic:
    _ = request  # the rate limiter reads it
    # Password and factor checks, with their lockouts (#1533), live in the service.
    await service.verify_disable_proof(
        session=session,
        user=current_user,
        password=payload.password,
        code=payload.code,
        email_code=payload.email_code,
    )
    # ``disable_totp`` decides about the recovery codes: a passkey that still counts
    # keeps them (ADR-0082 decision 7), otherwise they are cleared.
    await service.disable_totp(session=session, user=current_user)
    return TwoFactorStatusPublic(enabled=False)


@router.post(
    "/code",
    response_model=Message,
    summary="Send a code to turn off 2FA",
    description="For an account with no password: email a six-digit code to the "
    "account address. Send it back as email_code with POST "
    "/auth/users/me/security/2fa/disable.",
    responses={
        **AUTHENTICATED,
        status.HTTP_400_BAD_REQUEST: {
            "model": ApiError,
            "description": "The account has a password; enter it instead",
        },
        status.HTTP_429_TOO_MANY_REQUESTS: {
            "model": RateLimitedBody,
            "description": "A code was sent recently or too many were requested",
        },
    },
)
@limiter.limit(SETUP_LIMIT, key_func=account_address)
async def twofa_send_code(
    *,
    request: Request,
    session: SessionDep,
    current_user: RateLimitedOwnAccountAnyUser,
) -> Message:
    _ = request  # the rate limiter reads it
    await security_proof.start_code(session=session, user=current_user)
    return Message(message=security_proof.CODE_SENT_MESSAGE)
