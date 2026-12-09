"""What Events does when an organisation is verified (#2873).

Installed by ``register()`` from the Events manifest's ``registrations``, so the
organisations platform module imports no Events code
(``organisations.product_hooks``): after every verification decision, the
organiser backing the organisation follows it and its owners are notified
(``service.organiser_verification.organiser_follows``).

The Events service is imported when a decision runs, not when this module loads:
registrations run while ``src.database`` is still being imported, and the
service imports the database session factory.
"""

from sqlalchemy.ext.asyncio import AsyncSession

from src.organisations import product_hooks


async def organiser_follows(
    db: AsyncSession, decision: product_hooks.VerificationDecided
) -> None:
    from .service import organiser_verification

    await organiser_verification.organiser_follows(db, decision)


def register() -> None:
    product_hooks.on_verification_decided(organiser_follows)
