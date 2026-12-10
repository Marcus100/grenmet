"""One place for the HMAC pieces of signed QR codes and links.

Each use (event tickets, janitorial area labels, booking manage links, venue
check-in codes) keeps its own token format, key, tag length and purpose string, so a
token already printed or mailed keeps verifying. What is shared is the mechanics:
key derivation (HKDF-SHA256, RFC 5869), the truncated HMAC tag in hex or unpadded
URL-safe base64, and the constant-time comparison. A caller puts its purpose in the
signed message (or the HKDF info), so a tag made for one purpose never verifies for
another. Expiry stays with the caller, which owns the clock and the grace period.

Pure: no database, no clock, no settings.
"""

import base64
import hashlib
import hmac
from typing import Literal

Encoding = Literal["hex", "b64url"]


def hkdf_sha256(ikm: bytes, *, salt: bytes | None, info: bytes, length: int) -> bytes:
    """RFC 5869 HKDF with SHA-256. ``salt=None`` uses HashLen zero bytes."""
    if not 0 < length <= 255 * 32:
        raise ValueError("HKDF output length out of range")
    prk = hmac.new(
        salt if salt is not None else bytes(32), ikm, hashlib.sha256
    ).digest()
    output, block, counter = b"", b"", 1
    while len(output) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        output += block
        counter += 1
    return output[:length]


def derive_key(secret: str, *, info: bytes, length: int = 32) -> bytes:
    """A domain-separated key from the application secret (no salt)."""
    return hkdf_sha256(secret.encode(), salt=None, info=info, length=length)


def tag(
    key: bytes, message: bytes, *, length: int, encoding: Encoding = "b64url"
) -> str:
    """The first ``length`` bytes of HMAC-SHA256 as a string.

    ``b64url`` is unpadded URL-safe base64 of ``length`` bytes; ``hex`` keeps the
    first ``length`` hex characters (some tokens count characters, not bytes).
    """
    digest = hmac.new(key, message, hashlib.sha256).digest()
    if encoding == "hex":
        return digest.hex()[:length]
    return base64.urlsafe_b64encode(digest[:length]).rstrip(b"=").decode()


def matches(expected: str, supplied: str) -> bool:
    """Constant-time equality; never raises on non-ASCII input."""
    return hmac.compare_digest(expected.encode(), supplied.encode())
