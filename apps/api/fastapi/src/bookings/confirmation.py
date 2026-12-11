"""Confirm it's you before changing where deposits are paid (#3618).

``PUT /org/profile`` asks for a fresh "Confirm it's you" proof on the request's own
session (``auth.confirm_identity``) when it would change a payment field
(``service.changes_payment_settings``). It is the same proof the account app asks for
before deleting an account; an app session of any app can hold it. A token with no
session cannot prove it and is refused.
"""

from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.account_security import require_confirmation
from src.auth.models import User

PAYMENT_SETTINGS_CONFIRM_MESSAGE = (
    "For your safety, confirm it's you before changing where deposits are paid or "
    "where booking links and alerts are sent. A confirmation from the last 10 "
    "minutes is needed."
)


async def require_payment_settings_confirmation(
    session: AsyncSession, user: User, token: str
) -> None:
    """403 ``recent_sign_in_required`` unless this session confirmed it's you within
    ``AUTH_STEP_UP_MAX_AGE_MINUTES``."""
    await require_confirmation(
        session, user, token, message=PAYMENT_SETTINGS_CONFIRM_MESSAGE
    )
