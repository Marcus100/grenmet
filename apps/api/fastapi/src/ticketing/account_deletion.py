"""Ticketing's step in account deletion (``Domain.account_deletion``, #2873).

Moved from ``src/auth/service.py``. The deletion ends grants the account issued,
which can end a recipient's last Printix access (#1564): note who holds access in
every affected organisation before, and release what was lost after.
"""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.account_deletion import AccountDeletion, AfterAccessEnds
from src.ticketing import app_role


async def on_account_deleted(
    session: AsyncSession, deletion: AccountDeletion
) -> AfterAccessEnds:
    """Note Printix access holders now; release lost access after the grants end."""
    holders: dict[str, set[uuid.UUID]] = {
        organisation_id: await app_role.holders_of(session, organisation_id)
        for organisation_id in deletion.organisations
    }

    async def release() -> None:
        for organisation_id, before in holders.items():
            await app_role.release_lost(
                session, organisation_id, before - {deletion.user_id}
            )

    return release
