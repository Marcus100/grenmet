"""Social profile links as people type them, stored in one short form.

Pure functions (no database), shared by the domains that show a business's
social links (a booking business, an Events organiser). A handle or a profile
address is reduced to the handle; the web builds the https address from it, so a
stored value can never carry another scheme or host. Each function returns the
stored form, ``None`` for a blank entry, or raises ``ValueError`` with a message
the person can act on (FastAPI turns it into a 422).
"""

import re
from collections.abc import Collection
from urllib.parse import parse_qs, urlsplit

from src.utils.phone import PHONE_SEPARATORS, blank_to_none

__all__ = [
    "normalise_facebook",
    "normalise_instagram",
    "normalise_tiktok",
    "normalise_whatsapp",
]

_WHATSAPP = re.compile(r"^[1-9][0-9]{6,14}$")
#: Instagram usernames: letters, digits, dots and underscores, at most 30.
_INSTAGRAM_HANDLE = re.compile(r"^[A-Za-z0-9._]{1,30}$")
_INSTAGRAM_HOSTS = frozenset({"instagram.com", "www.instagram.com", "m.instagram.com"})
#: Facebook usernames: letters, digits and dots, 5 to 50 (a numeric id also fits).
_FACEBOOK_HANDLE = re.compile(r"^[A-Za-z0-9.]{5,50}$")
_FACEBOOK_ID = re.compile(r"^[0-9]{5,20}$")
_FACEBOOK_HOSTS = frozenset(
    {
        "facebook.com",
        "www.facebook.com",
        "m.facebook.com",
        "web.facebook.com",
        "fb.com",
        "www.fb.com",
    }
)
#: Facebook paths that are not a page or profile of their own.
_FACEBOOK_RESERVED = frozenset(
    {"events", "groups", "home.php", "login", "pages", "people", "share", "watch"}
)
#: TikTok usernames: letters, digits, dots and underscores, 2 to 24.
_TIKTOK_HANDLE = re.compile(r"^[A-Za-z0-9._]{2,24}$")
_TIKTOK_HOSTS = frozenset({"tiktok.com", "www.tiktok.com", "m.tiktok.com"})


def normalise_whatsapp(value: object) -> str | None:
    """A WhatsApp number as digits with the country code (``14734401234``),
    the form ``https://wa.me/<digits>`` needs."""
    text = blank_to_none(value)
    if text is None:
        return None
    compact = PHONE_SEPARATORS.sub("", text)
    if compact.startswith("+"):
        compact = compact[1:]
    elif compact.startswith("00"):
        compact = compact[2:]
    if not _WHATSAPP.fullmatch(compact):
        raise ValueError(
            "Enter the WhatsApp number with its country code, for example "
            "+1 473 440 1234"
        )
    return compact


def _address_parts(
    text: str, hosts: Collection[str], schemes: Collection[str], refusal: str
) -> tuple[list[str], str]:
    """The path segments and query of a profile address on one of ``hosts``.

    An address without a scheme (``instagram.com/name``) is read as https; any
    scheme outside ``schemes`` (``javascript:``, ``data:``) is refused."""
    if "://" in text:
        scheme = text.split("://", 1)[0].lower()
        if scheme not in schemes:
            raise ValueError(refusal)
        address = text
    elif ":" in text.split("/", 1)[0]:
        # "javascript:alert(1)//x" and friends: a scheme without the slashes.
        raise ValueError(refusal)
    else:
        address = f"https://{text}"
    try:
        parts = urlsplit(address)
        host = (parts.hostname or "").lower()
    except ValueError as error:
        raise ValueError(refusal) from error
    if parts.username is not None or host not in hosts:
        raise ValueError(refusal)
    return [segment for segment in parts.path.split("/") if segment], parts.query


def normalise_instagram(
    value: object, *, schemes: Collection[str] = ("http", "https")
) -> str | None:
    """An Instagram handle without ``@``. A profile address
    (``https://www.instagram.com/<handle>/``) is reduced to its handle."""
    text = blank_to_none(value)
    if text is None:
        return None
    handle = text
    if "/" in text or ":" in text:
        refusal = "Enter an Instagram handle or instagram.com address"
        segments, _ = _address_parts(text, _INSTAGRAM_HOSTS, schemes, refusal)
        if len(segments) != 1:
            raise ValueError(refusal)
        handle = segments[0]
    handle = handle.removeprefix("@")
    if not _INSTAGRAM_HANDLE.fullmatch(handle):
        raise ValueError(
            "Enter an Instagram handle: letters, numbers, dots and underscores, "
            "at most 30"
        )
    return handle


def normalise_facebook(
    value: object, *, schemes: Collection[str] = ("https",)
) -> str | None:
    """A Facebook page or profile username, or the numeric id of a
    ``profile.php?id=<id>`` address."""
    text = blank_to_none(value)
    if text is None:
        return None
    handle = text
    if "/" in text or ":" in text:
        refusal = "Enter a Facebook username or facebook.com address"
        segments, query = _address_parts(text, _FACEBOOK_HOSTS, schemes, refusal)
        if segments == ["profile.php"]:
            ids = parse_qs(query).get("id", [])
            if len(ids) != 1 or not _FACEBOOK_ID.fullmatch(ids[0]):
                raise ValueError(refusal)
            return ids[0]
        if len(segments) != 1:
            raise ValueError(refusal)
        handle = segments[0]
    handle = handle.removeprefix("@")
    if handle.lower() in _FACEBOOK_RESERVED or not _FACEBOOK_HANDLE.fullmatch(handle):
        raise ValueError(
            "Enter a Facebook username: letters, numbers and dots, 5 to 50"
        )
    return handle


def normalise_tiktok(
    value: object, *, schemes: Collection[str] = ("https",)
) -> str | None:
    """A TikTok handle without ``@``. A profile address
    (``https://www.tiktok.com/@<handle>``) is reduced to its handle."""
    text = blank_to_none(value)
    if text is None:
        return None
    handle = text
    if "/" in text or ":" in text:
        refusal = "Enter a TikTok handle or tiktok.com/@ address"
        segments, _ = _address_parts(text, _TIKTOK_HOSTS, schemes, refusal)
        if len(segments) != 1 or not segments[0].startswith("@"):
            raise ValueError(refusal)
        handle = segments[0]
    handle = handle.removeprefix("@")
    if not _TIKTOK_HANDLE.fullmatch(handle):
        raise ValueError(
            "Enter a TikTok handle: letters, numbers, dots and underscores, 2 to 24"
        )
    return handle
