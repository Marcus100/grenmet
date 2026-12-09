"""Passkey routes under ``/auth/passkeys`` (ADR-0082). Behind the ``passkeys`` flag:
off, every route answers 404 as if it did not exist. Signed-in routes check the session
first (a logged-out request is 401 whatever the flag says), then the flag."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from starlette.requests import Request

from src.auth.passkeys import service
from src.auth.passkeys.schemas import (
    PasskeyOptionsPublic,
    PasskeyPublic,
    PasskeyRegistered,
    PasskeyRegisterVerify,
    PasskeyRename,
    PasskeySignInVerify,
)
from src.auth.schemas import SessionLoginResponse
from src.dependencies import OwnAccountAnyUser, SessionDep, TokenDep
from src.feature_flags.dependencies import require_flag
from src.feature_flags.keys import PASSKEYS
from src.models import ApiError, Message
from src.openapi_responses import RateLimitedBody
from src.rate_limit import limiter

router = APIRouter(prefix="/auth/passkeys", tags=["passkeys"])

_passkeys_on = Depends(require_flag(PASSKEYS))
# Declared after the user parameter so authentication answers first.
PasskeysOn = Annotated[None, _passkeys_on]

_FLAG_OFF = {"model": ApiError, "description": "Passkeys are not switched on"}
_RATE_LIMITED = {"model": RateLimitedBody, "description": "Too many attempts"}
_GENERIC = {
    "model": ApiError,
    "description": "The passkey could not be used (one answer for every reason)",
}


@router.post(
    "/sign-in/options",
    dependencies=[_passkeys_on],
    response_model=PasskeyOptionsPublic,
    status_code=200,
    summary="Start a passkey sign-in",
    description="Intentionally public: no account is known before the assertion verifies. Returns the options for navigator.credentials.get (discoverable credentials, user verification required) and a ceremony token the auth site keeps in a __Host- cookie (Secure, HttpOnly, SameSite=Lax) for five minutes. The challenge is single use.",
    responses={404: _FLAG_OFF, 429: _RATE_LIMITED},
)
@limiter.limit("30/minute")
async def sign_in_options(
    *, request: Request, session: SessionDep
) -> PasskeyOptionsPublic:
    _ = request
    return await service.authentication_options(session)


@router.post(
    "/sign-in/verify",
    dependencies=[_passkeys_on],
    response_model=SessionLoginResponse,
    status_code=200,
    summary="Sign in with a passkey",
    description="Intentionally public: the signed assertion is the proof. Opens the same account session as an emailed-code sign-in. A wrong origin, wrong relying party, replayed or expired challenge, another browser's token, missing user verification, a passkey that is unknown, disabled or outside the pilot, and a sign count going backwards all give the same 400. An account with two-step verification on whose passkey does not stand in for it also sends totp_code.",
    responses={
        400: _GENERIC,
        404: _FLAG_OFF,
        429: _RATE_LIMITED,
    },
)
@limiter.limit("30/minute")
async def sign_in_verify(
    *, request: Request, session: SessionDep, body: PasskeySignInVerify
) -> SessionLoginResponse:
    return await service.authentication_verify(session, request, body)


@router.post(
    "/register/options",
    response_model=PasskeyOptionsPublic,
    status_code=200,
    summary="Start adding a passkey",
    description="Returns the options for navigator.credentials.create (discoverable credential and user verification required, attestation none, existing passkeys excluded) and a ceremony token bound to this session. Needs a sign-in from the last 10 minutes (403 recent_sign_in_required). Where two-step is required and the account has a second factor, the session must have passed it (403 two_step_session_required). The first passkey of a privileged account needs a session opened by an emailed code (403 mailbox_proof_required).",
    responses={
        400: _GENERIC,
        401: {"model": ApiError, "description": "Authentication required"},
        403: {"model": ApiError, "description": "Fresh proof required"},
        404: _FLAG_OFF,
        429: _RATE_LIMITED,
    },
)
@limiter.limit("30/minute")
async def register_options(
    *,
    request: Request,
    session: SessionDep,
    current_user: OwnAccountAnyUser,
    _flag: PasskeysOn,
    token: TokenDep,
) -> PasskeyOptionsPublic:
    _ = request
    return await service.registration_options(session, current_user, token)


@router.post(
    "/register/verify",
    response_model=PasskeyRegistered,
    status_code=201,
    summary="Finish adding a passkey",
    description="Checks the challenge, origin, relying party, user verification and attestation, then stores the passkey, audits it and emails one notice to the account holder. The first passkey of a privileged account that is not a superuser also returns eight recovery codes, once, and ends the account's other sessions.",
    responses={
        400: _GENERIC,
        401: {"model": ApiError, "description": "Authentication required"},
        403: {"model": ApiError, "description": "Fresh proof required"},
        404: _FLAG_OFF,
        429: _RATE_LIMITED,
    },
)
@limiter.limit("30/minute")
async def register_verify(
    *,
    request: Request,
    session: SessionDep,
    current_user: OwnAccountAnyUser,
    _flag: PasskeysOn,
    token: TokenDep,
    body: PasskeyRegisterVerify,
) -> PasskeyRegistered:
    _ = request
    return await service.registration_verify(session, current_user, token, body)


@router.get(
    "",
    response_model=list[PasskeyPublic],
    status_code=200,
    summary="List your passkeys",
    description="Your own passkeys only; no key material is returned.",
    responses={
        401: {"model": ApiError, "description": "Authentication required"},
        404: _FLAG_OFF,
    },
)
async def list_passkeys(
    *, session: SessionDep, current_user: OwnAccountAnyUser, _flag: PasskeysOn
) -> list[PasskeyPublic]:
    return await service.list_passkeys(session, current_user)


@router.patch(
    "/{passkey_id}",
    response_model=PasskeyPublic,
    status_code=200,
    summary="Rename a passkey",
    description="Needs only the session. Someone else's passkey is 404.",
    responses={
        401: {"model": ApiError, "description": "Authentication required"},
        404: _FLAG_OFF,
    },
)
async def rename_passkey(
    *,
    session: SessionDep,
    current_user: OwnAccountAnyUser,
    _flag: PasskeysOn,
    passkey_id: uuid.UUID,
    body: PasskeyRename,
) -> PasskeyPublic:
    return await service.rename(session, current_user, passkey_id, body.nickname)


@router.delete(
    "/{passkey_id}",
    response_model=Message,
    status_code=200,
    summary="Remove a passkey",
    description="Needs a sign-in from the last 10 minutes (403 recent_sign_in_required), and where two-step is required a session that passed it. Takes back the two-step and step-up stamps the passkey gave to sessions, audits, and emails one notice. A privileged account cannot remove its last second factor (409). Someone else's passkey is 404.",
    responses={
        401: {"model": ApiError, "description": "Authentication required"},
        403: {"model": ApiError, "description": "Fresh proof required"},
        404: _FLAG_OFF,
        409: {
            "model": ApiError,
            "description": "Last second factor of a privileged account",
        },
    },
)
async def remove_passkey(
    *,
    session: SessionDep,
    current_user: OwnAccountAnyUser,
    _flag: PasskeysOn,
    token: TokenDep,
    passkey_id: uuid.UUID,
) -> Message:
    await service.remove(session, current_user, token, passkey_id)
    return Message(message="Passkey removed")
