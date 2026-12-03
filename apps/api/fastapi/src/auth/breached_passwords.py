"""Refuse a new password that appears in a known data breach (#2422).

The Have I Been Pwned Pwned Passwords range API is asked with only the first five
hex characters of the password's SHA-1. The full hash never leaves this server; the
match is made here against the suffixes the API returns. ``Add-Padding: true`` makes
the API pad its answer with entries whose count is 0, so the answer's size does not
show how many breached hashes share the prefix. The API needs no key.

Fails open: a timeout, a transport error, or any answer other than 200 is logged
(without the password, the hash or the prefix) and the password is accepted, so a
provider outage never blocks a sign-up or a password change.

The setting is ``BREACH_CHECK_ENABLED`` (``src/auth/config.py``). Unset, the
check is on in production and off elsewhere.
"""

import asyncio
import hashlib
import logging

import httpx
from fastapi import status

from src.auth.config import auth_settings
from src.exceptions import AppException

logger = logging.getLogger(__name__)

#: Fixed host, not user input. Outbound rules that cover user-chosen URLs do not apply.
RANGE_URL = "https://api.pwnedpasswords.com/range/{prefix}"
PREFIX_LENGTH = 5
TIMEOUT_SECONDS = 2.0

# Test seam: an httpx transport (e.g. MockTransport) used instead of the network.
_transport: httpx.AsyncBaseTransport | None = None


class BreachedPasswordError(AppException):
    def __init__(self) -> None:
        super().__init__(
            "This password has appeared in a known data breach. Choose a different password.",
            status.HTTP_400_BAD_REQUEST,
        )


def enabled() -> bool:
    """The setting when it is set; otherwise on in production only."""
    setting = auth_settings.BREACH_CHECK_ENABLED
    if setting is None:
        return auth_settings.ENVIRONMENT == "production"
    return setting


def _appears(range_body: str, suffix: str) -> bool:
    """True when the answer lists ``suffix`` with a count above 0 (padding has 0)."""
    for line in range_body.splitlines():
        found, _, count = line.strip().partition(":")
        if found.upper() == suffix and count.strip().isdigit() and int(count) > 0:
            return True
    return False


async def refuse_if_breached(password: str) -> None:
    """Raise ``BreachedPasswordError`` when the password is in a known breach.

    Returns without raising when the check is off, the password is not listed, or the
    provider could not answer in ``TIMEOUT_SECONDS`` (fail open, logged)."""
    if not enabled():
        return
    digest = (
        hashlib.sha1(password.encode("utf-8"), usedforsecurity=False)
        .hexdigest()
        .upper()
    )
    prefix, suffix = digest[:PREFIX_LENGTH], digest[PREFIX_LENGTH:]
    try:
        async with asyncio.timeout(TIMEOUT_SECONDS):
            async with httpx.AsyncClient(
                timeout=TIMEOUT_SECONDS, transport=_transport
            ) as client:
                response = await client.get(
                    RANGE_URL.format(prefix=prefix), headers={"Add-Padding": "true"}
                )
    except (httpx.HTTPError, TimeoutError) as exc:
        logger.warning(
            "Breached password check skipped: %s",
            type(exc).__name__,
            extra={"error_type": type(exc).__name__},
        )
        return
    if response.status_code != 200:
        logger.warning("Breached password check skipped: HTTP %s", response.status_code)
        return
    if _appears(response.text, suffix):
        raise BreachedPasswordError()
