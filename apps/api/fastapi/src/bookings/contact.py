"""How customers reach a business by hand: normalising the profile's contact fields.

Pure functions (no database) used by the profile schema's validators. Each one
takes what a studio typed and returns the stored form, ``None`` for a blank
entry, or raises ``ValueError`` with a message the studio can act on (FastAPI
turns it into a 422).
"""

from src.contacts.social import normalise_instagram, normalise_whatsapp
from src.utils.phone import blank_to_none as _blank_to_none
from src.utils.phone import normalise_phone

__all__ = [
    "normalise_email",
    "normalise_instagram",
    "normalise_phone",
    "normalise_whatsapp",
]


def normalise_email(value: object) -> str | None:
    """Blank becomes ``None``; ``EmailStr`` checks the address itself."""
    return _blank_to_none(value)
