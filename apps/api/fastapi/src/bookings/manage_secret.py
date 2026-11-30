"""Readable manage links: ``<REFERENCE>-<secret>`` (issue #1952).

A guest's manage address reads ``/<business slug>/booking/BBB-1001-<secret>``. The
reference (``references.py``) only names the booking and grants nothing. The secret
is ``secrets.token_urlsafe(16)``: 128 random bits, 22 URL-safe characters. Only its
SHA-256 is stored (``booking.manage_secret_hash``), like the legacy token's.

Verification is selector and verifier: the reference selects the bookings that
carry it (a reference is unique per business, so a few businesses may share one),
and the secret's hash is compared with each stored hash in constant time
(``hmac.compare_digest``). A booking opens only when the secret belongs to the
booking the reference names. A wrong secret, a wrong reference, a reference alone and
a cleared hash all fall through to the caller's single 404.

Older forms keep working: the legacy random token (43 characters, no reference) and
the signed link (``manage_link``, with dots). A token that does not match the shape
below is never treated as this form.
"""

import hashlib
import re
import secrets
from hmac import compare_digest

#: 16 bytes = 128 bits, encoded as 22 URL-safe base64 characters.
SECRET_BYTES = 16
SECRET_LENGTH = 22

# The reference part is a short prefix and a number (``BBB-1001``); the secret is the
# last 22 characters, which may themselves hold ``-`` or ``_``.
_SHAPE = re.compile(
    r"^(?P<reference>[A-Z][A-Z0-9]{0,7}-[0-9]{1,12})-(?P<secret>[A-Za-z0-9_-]{22})$"
)


def new_secret() -> tuple[str, str]:
    """A fresh ``(secret, sha256 hex)``. Only the hash is ever stored."""
    secret = secrets.token_urlsafe(SECRET_BYTES)
    return secret, hash_secret(secret)


def hash_secret(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def compose(reference: str, secret: str) -> str:
    """The token in the manage address: the reference, a dash, the secret."""
    return f"{reference}-{secret}"


def parse(token: str) -> tuple[str, str] | None:
    """``(reference, secret)`` for a token of this form, else None."""
    match = _SHAPE.fullmatch(token)
    if match is None:
        return None
    return match["reference"], match["secret"]


def matches(stored_hash: str | None, secret: str) -> bool:
    """Whether ``secret`` is the one whose hash is stored, compared in constant
    time. A cleared hash (retention) never matches."""
    if stored_hash is None:
        return False
    return compare_digest(stored_hash.encode(), hash_secret(secret).encode())
