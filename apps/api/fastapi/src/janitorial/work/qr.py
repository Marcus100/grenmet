"""Signed area codes for the QR labels.

The printed area code (``GND-A0010``) is public and guessable, so a label
carries ``v1.<code>.<signature>`` instead: an HMAC of the code under a key
derived (HKDF-SHA256, RFC 5869) from ``SECRET_KEY`` with a domain-separated
info string, the same approach as the bookings manage links. The leading key id
lets a later change add a new derivation; rotating ``SECRET_KEY`` itself
invalidates every printed label, so labels are reprinted with it (docs/env.md). A
scan with an unknown key id, or a missing, edited or moved signature, is
refused. A scan is a record of a label, not proof of presence: the label never
changes, so anyone with a photo of it can produce the same token.
"""

import base64
import hashlib
import hmac

from src.auth.config import auth_settings

CURRENT_VERSION = "v1"
_KEY_INFO = {"v1": b"janitorial-area-qr-key-v1"}
_CONTEXT = b"janitorial-area-qr:"
_SIGNATURE_BYTES = 12


def _hkdf(ikm: bytes, *, info: bytes, length: int = 32) -> bytes:
    prk = hmac.new(bytes(32), ikm, hashlib.sha256).digest()
    output, block, counter = b"", b"", 1
    while len(output) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        output += block
        counter += 1
    return output[:length]


def _signature(version: str, code: str) -> str:
    key = _hkdf(
        auth_settings.SECRET_KEY.get_secret_value().encode(), info=_KEY_INFO[version]
    )
    digest = hmac.new(
        key, _CONTEXT + version.encode() + b":" + code.encode(), hashlib.sha256
    ).digest()
    return base64.urlsafe_b64encode(digest[:_SIGNATURE_BYTES]).decode().rstrip("=")


def sign_area(code: str) -> str:
    return f"{CURRENT_VERSION}.{code}.{_signature(CURRENT_VERSION, code)}"


def verify_area(token: str) -> str | None:
    """The area code the token signs, or ``None`` when it is not genuine."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    version, code, signature = parts
    if version not in _KEY_INFO or not code:
        return None
    if hmac.compare_digest(signature.encode(), _signature(version, code).encode()):
        return code
    return None
