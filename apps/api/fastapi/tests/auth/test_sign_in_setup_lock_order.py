"""Sign-in setup takes the one global lock order (#3443): active superusers in id
order, then the account rows. A superuser issuing a link for an account that is being
deactivated at the same moment must not deadlock."""

import asyncio
import uuid

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import service, sign_in_setup, superuser_invitation
from src.auth.models import User
from src.auth.schemas import UserUpdate
from src.database import async_session_factory
from src.exceptions import AppException
from tests.factories import make_user

pytestmark = pytest.mark.asyncio


async def _issuer_and_lower_target(db: AsyncSession) -> tuple[User, User]:
    """A superuser issuer and a plain target whose id sorts before the issuer's, so a
    plain id-order lock takes the target first while the global order takes the issuer
    first. Ids are random, so make two accounts and promote the higher one."""
    first, second = await make_user(db), await make_user(db)
    target, issuer = sorted((first, second), key=lambda user: user.id)
    issuer.is_superuser = True
    await db.commit()
    return issuer, target


async def test_issue_and_deactivate_do_not_deadlock(db_async: AsyncSession) -> None:
    issuer, target = await _issuer_and_lower_target(db_async)
    issuer_id, target_id = issuer.id, target.id

    deactivator_ready = asyncio.Event()
    issue_waiting = asyncio.Event()

    async def deactivate() -> str:
        async with async_session_factory() as session:
            # Hold the superuser locks first, as update_user does, and let the issue
            # start. Plain id order would have the issue take the target row now and
            # then wait on the issuer row held here: a deadlock.
            await superuser_invitation.lock_active_superusers(session)
            deactivator_ready.set()
            await issue_waiting.wait()
            await asyncio.sleep(0.5)
            row = await session.get(User, target_id)
            assert row is not None
            await service.update_user(
                session=session, db_user=row, user_in=UserUpdate(is_active=False)
            )
            return "deactivated"

    async def issue() -> str:
        await deactivator_ready.wait()
        async with async_session_factory() as session:
            actor = await session.get(User, issuer_id)
            assert actor is not None
            issue_waiting.set()
            try:
                await sign_in_setup.issue(
                    session,
                    actor,
                    target_id,
                    identity_confirmed=True,
                    reason="Work mailbox not live yet",
                )
            except AppException as exc:
                # The account was deactivated first: refused, not deadlocked.
                refused_status = exc.status_code
                assert refused_status == 409
                return "refused"
            return "issued"

    outcomes = await asyncio.wait_for(asyncio.gather(deactivate(), issue()), 20)

    assert outcomes[0] == "deactivated"
    assert outcomes[1] in {"issued", "refused"}
    assert isinstance(issuer_id, uuid.UUID)
