"""Ticketing's sign-in role follows organisation access (#1564, #2873).

Installed by ``register()`` from the Ticketing manifest's ``registrations``, so
the organisations platform module imports no Ticketing code
(``organisations.product_hooks``). Before an access change it notes who holds
Ticketing access in the organisation (``app_role.holders_of``); after it, those who
lost their last access lose ``ticketing-member`` (``app_role.release_lost``).
"""

from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations import product_hooks

from . import app_role


async def watch(
    session: AsyncSession, organisation_id: str
) -> product_hooks.AfterAccessChange:
    holders = await app_role.holders_of(session, organisation_id)

    async def release() -> None:
        await app_role.release_lost(session, organisation_id, holders)

    return release


def register() -> None:
    product_hooks.watch_access(app_role.APP_KEY, watch)
