"""Request and response bodies of the passkey routes (ADR-0082)."""

import uuid
from typing import Any

from pydantic import Field, field_validator

from src.models import BaseModel, UtcDateTime

NICKNAME_MAX_LENGTH = 60


def _no_nul(value: str | None) -> str | None:
    """PostgreSQL text cannot hold U+0000; refuse it as a validation error."""
    if value is not None and "\x00" in value:
        raise ValueError("The name cannot contain a null character")
    return value


class PasskeyOptionsPublic(BaseModel):
    """The options for ``navigator.credentials.create`` or ``get`` and the ceremony token.

    The auth site keeps ``ceremony_token`` in a ``__Host-`` cookie (Secure, HttpOnly,
    SameSite=Lax) for ``expires_in_seconds`` and sends it back with the browser's answer.
    A different browser has no such cookie, so its answer is refused."""

    options: dict[str, Any]
    ceremony_token: str
    expires_in_seconds: int


class PasskeyRegisterVerify(BaseModel):
    ceremony_token: str = Field(min_length=32, max_length=256)
    credential: dict[str, Any] = Field(
        description="The credential the browser returned from credentials.create()."
    )
    nickname: str | None = Field(default=None, max_length=NICKNAME_MAX_LENGTH)

    _nickname_text = field_validator("nickname")(_no_nul)


class PasskeySignInVerify(BaseModel):
    ceremony_token: str = Field(min_length=32, max_length=256)
    credential: dict[str, Any] = Field(
        description="The credential the browser returned from credentials.get()."
    )
    totp_code: str | None = Field(
        default=None,
        max_length=32,
        description="An authenticator or recovery code, for an account with two-step "
        "verification on whose passkey does not stand in for it.",
    )


class PasskeyRename(BaseModel):
    nickname: str = Field(min_length=1, max_length=NICKNAME_MAX_LENGTH)

    _nickname_text = field_validator("nickname")(_no_nul)


class PasskeyPublic(BaseModel):
    id: uuid.UUID
    nickname: str
    authenticator_name: str
    transports: list[str]
    backup_eligible: bool
    backup_state: bool
    created_at: UtcDateTime
    last_used_at: UtcDateTime
    disabled: bool = Field(
        description="True after a refused copy: the passkey cannot sign in; remove it."
    )


class PasskeyRegistered(BaseModel):
    passkey: PasskeyPublic
    recovery_codes: list[str] | None = Field(
        default=None,
        description="Eight recovery codes, shown once, with the first passkey of a "
        "privileged account that is not a superuser. Only hashes are stored.",
    )
