"""Signed area codes for the QR labels.

The printed area code (``GND-A0010``) is public and guessable, so a label
carries ``<code>.<signature>`` instead: an HMAC of the code under the server
secret. A scan with a missing, edited or moved signature is refused, so a
visit can only start from a label this server issued.
"""

import base64
import hashlib
import hmac

from src.auth.config import auth_settings

_CONTEXT = b"janitorial-area-qr:v1:"
_SIGNATURE_BYTES = 12


def _signature(code: str) -> str:
    digest = hmac.new(
        auth_settings.SECRET_KEY.get_secret_value().encode(),
        _CONTEXT + code.encode(),
        hashlib.sha256,
    ).digest()
    return base64.urlsafe_b64encode(digest[:_SIGNATURE_BYTES]).decode().rstrip("=")


def sign_area(code: str) -> str:
    return f"{code}.{_signature(code)}"


def verify_area(token: str) -> str | None:
    """The area code the token signs, or ``None`` when it is not genuine."""
    code, separator, signature = token.partition(".")
    if not separator or not code:
        return None
    if hmac.compare_digest(signature.encode(), _signature(code).encode()):
        return code
    return None
