"""A fresh emailed code as the proof for a sensitive account change (#3080).

An account that signs in only with email codes (``password_setup_pending``) has no
password to type. For turning off two-step verification it proves itself with a
six-digit code emailed to its address, together with an authenticator or recovery code
(checked by the caller). The code uses the sign-in code store: hashed, expiring, single
use, locked after five wrong guesses. Sending is limited per mailbox by the same
cooldown and hourly cap as sign-in codes. Wrong guesses also count on the sign-in
lockout for the account address, like the email-change proof.
"""

from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import app_service
from src.auth.account_security import has_usable_password
from src.auth.exceptions import (
    EmailChangeRateLimitedError,
)
from src.auth.lockout import (
    SIGNED_IN,
    email_code_cooldown,
    email_code_send_limit,
    normalised_address,
    record_sign_in_failure,
)
from src.auth.models import User
from src.auth.modern_models import AuthChallenge
from src.exceptions import AppException

CODE_PURPOSE = "security-proof"
CODE_SUBJECT = "Your security code"
CODE_APP_LABEL = "account security"
CODE_SENT_MESSAGE = "We sent a 6-digit code to your email address."
CODE_REQUIRED_MESSAGE = "Enter the 6-digit code we emailed you."
HAS_PASSWORD_MESSAGE = "This account has a password. Enter your password instead."


async def start_code(*, session: AsyncSession, user: User) -> None:
    """Email a code to the account address. Only for an account with no password."""
    if has_usable_password(user):
        raise AppException(HAS_PASSWORD_MESSAGE, 400)
    key = normalised_address(user.email)
    if not await email_code_cooldown.allow(key):
        raise EmailChangeRateLimitedError(
            "Wait a minute before asking for another code."
        )
    if not await email_code_send_limit.allow(key):
        raise EmailChangeRateLimitedError(
            "Too many codes were requested. Try again later."
        )
    code = await app_service._issue_code(
        session, purpose=CODE_PURPOSE, target=user.email, user_id=user.id
    )
    await session.commit()
    # Sent after the commit, in the background, like the sign-in code.
    app_service._schedule_code_email(
        email=user.email,
        app_label=CODE_APP_LABEL,
        code=code,
        subject=CODE_SUBJECT,
    )


async def check_code(
    *, session: AsyncSession, user: User, email_code: str | None
) -> AuthChallenge:
    """Return the stored code when ``email_code`` matches it, without using it up.

    A missing, wrong, expired or used code raises 400. A wrong guess counts on the
    sign-in lockout. Call ``use_up`` once every other check has passed, so a wrong
    authenticator code does not cost the person a second email."""
    if not email_code or not email_code.strip():
        raise AppException(CODE_REQUIRED_MESSAGE, 400)
    try:
        return await app_service._verify_code(
            session,
            purpose=CODE_PURPOSE,
            target=user.email,
            code=email_code.strip(),
            consume=False,
        )
    except AppException:
        await record_sign_in_failure(user.email, SIGNED_IN)
        raise


async def use_up(*, session: AsyncSession, challenge: AuthChallenge) -> None:
    """Delete the code so it cannot be used again."""
    await session.delete(challenge)
    await session.flush()
