"""Closing connected-app records when access is removed (ADR-0072 decision 1, #2539).

A connection is a record beside the access role. When a role link is removed
outside Leave (account deletion, a removed role assignment, an access-review
revoke), the person's open connection to that app closes in the same
transaction. The caller commits.
"""

import uuid
from datetime import datetime

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.apps import all_apps
from src.auth.models import AppConnection, Role
from src.utils.datetime import utc_now


async def close_for_role(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    role_id: uuid.UUID,
    now: datetime | None = None,
) -> None:
    """Close the person's open connections to the apps whose default role this is."""
    role_name = await session.scalar(select(Role.name).where(Role.id == role_id))
    if not role_name:
        return
    keys = [app.key for app in all_apps() if app.default_role == role_name]
    if not keys:
        return
    await session.execute(
        update(AppConnection)
        .where(
            AppConnection.user_id == user_id,
            AppConnection.app_key.in_(keys),
            AppConnection.removed_at.is_(None),
        )
        .values(removed_at=now or utc_now())
    )


async def close_all(
    session: AsyncSession, *, user_id: uuid.UUID, now: datetime | None = None
) -> None:
    """Close every open connection of the person (account deletion)."""
    await session.execute(
        update(AppConnection)
        .where(
            AppConnection.user_id == user_id,
            AppConnection.removed_at.is_(None),
        )
        .values(removed_at=now or utc_now())
    )
