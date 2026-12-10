"""The current Terms and Privacy Notice versions, and who has agreed (#3419).

Sign-up is the agreement: the button reads "Agree and create account" with the two
links above it, and the account's row records the versions and the time. Changing a
version here makes every account see one "Agree" screen at its next sign-in, once.
Bump a version in the same change that publishes the new text at barrels.gd/terms or
barrels.gd/privacy.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.models import TermsAcceptance
from src.exceptions import AppException

#: The dates the published texts took effect (ISO date, so versions sort).
CURRENT_TERMS_VERSION = "2026-12-10"
CURRENT_PRIVACY_VERSION = "2026-12-10"

SOURCE_SIGN_UP = "sign_up"
SOURCE_SIGN_IN = "sign_in"
SOURCE_RE_ACCEPT = "re_accept"

NOT_AGREED_DETAIL = (
    "Agree to the current Terms and Privacy Notice to create an account."
)
STALE_DETAIL = "The Terms or Privacy Notice changed. Reload the page and agree again."


@dataclass(frozen=True)
class Agreement:
    terms_version: str | None
    privacy_version: str | None

    def is_current(self) -> bool:
        return (
            self.terms_version == CURRENT_TERMS_VERSION
            and self.privacy_version == CURRENT_PRIVACY_VERSION
        )


def require_current(agreement: Agreement) -> None:
    """Refuse a sign-up that did not agree to the current versions."""
    if agreement.terms_version is None or agreement.privacy_version is None:
        raise AppException(NOT_AGREED_DETAIL, 400)
    if not agreement.is_current():
        raise AppException(STALE_DETAIL, 400)


async def latest(session: AsyncSession, user_id: uuid.UUID) -> TermsAcceptance | None:
    return (
        await session.scalars(
            select(TermsAcceptance)
            .where(TermsAcceptance.user_id == user_id)
            .order_by(TermsAcceptance.accepted_at.desc())
            .limit(1)
        )
    ).first()


def record(
    session: AsyncSession,
    user_id: uuid.UUID,
    *,
    source: str,
    at: datetime | None = None,
) -> TermsAcceptance:
    """Add the current versions as accepted now. The caller commits."""
    row = TermsAcceptance(
        user_id=user_id,
        terms_version=CURRENT_TERMS_VERSION,
        privacy_version=CURRENT_PRIVACY_VERSION,
        source=source,
    )
    if at is not None:
        row.accepted_at = at
    session.add(row)
    return row


def needs_acceptance(row: TermsAcceptance | None) -> bool:
    return (
        row is None
        or row.terms_version != CURRENT_TERMS_VERSION
        or row.privacy_version != CURRENT_PRIVACY_VERSION
    )


async def record_if_needed(
    session: AsyncSession, user_id: uuid.UUID, *, source: str
) -> None:
    """Record the current versions unless the account already agreed to them."""
    if needs_acceptance(await latest(session, user_id)):
        record(session, user_id, source=source)
