"""Offboarding lock behaviour (#3443): the existence and organisation check runs
before any superuser lock, and concurrent offboarding or account edits serialise on
the one global order (active superusers in id order, then the account row)."""

import asyncio
import uuid

import pyotp
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth import service, superuser_invitation, totp
from src.auth.config import auth_settings
from src.auth.exceptions import LastSuperuserError
from src.auth.models import RoleAssignmentScope, User
from src.auth.schemas import UserUpdate
from src.baseline import service as baseline_service
from src.baseline.console_guard import TRUSTED
from src.database import async_session_factory
from src.exceptions import AppException
from src.hr.models import Grade
from src.staff.models import StaffCredential
from src.utils.datetime import utc_now
from tests.factories import (
    assign_role,
    make_department,
    make_role_with_permission,
    make_user,
)

pytestmark = pytest.mark.asyncio

DEPT = "dept_offboard_locks"
GRADE = "GRADE_OFFBOARD_LOCKS"


@pytest.fixture(autouse=True)
def encryption(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        auth_settings, "AUTH_TOTP_ENCRYPTION_KEYS", [Fernet.generate_key().decode()]
    )
    monkeypatch.setattr(auth_settings, "AUTH_PRIVILEGED_MFA_MODE", "disabled")


async def _staff_superuser(db: AsyncSession) -> tuple[User, str]:
    """An active superuser with a staff credential, an authenticator and a two-step
    session. Returns the user and the access token of that session."""
    await make_department(db, DEPT)
    if not await db.get(Grade, GRADE):
        db.add(Grade(id=GRADE, department_id=DEPT, code="OL", label="Officer", rank=1))
    user = await make_user(db, superuser=True)
    user.totp_enabled = True
    user.totp_secret = totp.encrypt_secret(pyotp.random_base32())
    db.add(user)
    db.add(
        StaffCredential(
            user_id=user.id,
            department_id=DEPT,
            grade_id=GRADE,
            number=f"OL-{uuid.uuid4().hex[:8]}",
        )
    )
    await db.commit()
    stored, _ = await service.create_session(
        session=db,
        user=user,
        client_type="web",
        app_name="auth",
        mfa_verified_at=utc_now(),
    )
    token, _ = service.issue_access_token_for_user(
        user=user,
        expires_delta=service.get_session_access_token_expires_delta(),
        db_session=stored,
    )
    return user, token


async def _keep_only(db: AsyncSession, keep: list[uuid.UUID]) -> None:
    await db.execute(
        update(User)
        .where(User.is_superuser.is_(True), User.id.not_in(keep))
        .values(is_active=False)
    )
    await db.commit()


async def _active_superusers(db: AsyncSession) -> set[uuid.UUID]:
    rows = await db.scalars(
        select(User.id).where(User.is_superuser.is_(True), User.is_active.is_(True))
    )
    return set(rows.all())


async def _offboard(actor_id: uuid.UUID, target_id: uuid.UUID, token: str) -> str:
    async with async_session_factory() as session:
        actor = await session.get(User, actor_id)
        assert actor is not None
        try:
            await baseline_service.offboard(
                session, actor, target_id, token=token, console_guard=TRUSTED
            )
        except AppException:
            await session.rollback()
            return "refused"
        return "done"


async def _deactivate(user_id: uuid.UUID) -> str:
    async with async_session_factory() as session:
        row = await session.get(User, user_id)
        assert row is not None
        try:
            await service.update_user(
                session=session, db_user=row, user_in=UserUpdate(is_active=False)
            )
        except AppException, LastSuperuserError:
            await session.rollback()
            return "refused"
        return "done"


async def test_unknown_account_is_refused_before_any_superuser_lock(
    db_async: AsyncSession,
) -> None:
    """A missing account is a 404 without waiting on the superuser locks, which
    another change holds here."""
    admin = await make_user(db_async)
    role, _ = await make_role_with_permission(db_async, "hr.setup.manage")
    await assign_role(
        db_async,
        user=admin,
        role=role,
        scope=RoleAssignmentScope.ALL,
        organisation_id="gaa",
    )
    async with async_session_factory() as holder:
        await superuser_invitation.lock_active_superusers(holder)
        async with async_session_factory() as session:
            actor = await session.get(User, admin.id)
            assert actor is not None
            with pytest.raises(AppException) as raised:
                await asyncio.wait_for(
                    baseline_service.offboard(
                        session,
                        actor,
                        uuid.uuid4(),
                        token="unused",
                        console_guard=TRUSTED,
                    ),
                    5,
                )
        assert raised.value.status_code == 404
        await holder.rollback()


async def test_two_offboardings_at_once_leave_one_superuser(
    db_async: AsyncSession,
) -> None:
    first, first_token = await _staff_superuser(db_async)
    second, second_token = await _staff_superuser(db_async)
    await _keep_only(db_async, [first.id, second.id])

    outcomes = await asyncio.wait_for(
        asyncio.gather(
            _offboard(first.id, second.id, first_token),
            _offboard(second.id, first.id, second_token),
        ),
        30,
    )

    assert sorted(outcomes) == ["done", "refused"]
    assert len(await _active_superusers(db_async)) == 1


async def test_offboarding_against_update_user_leaves_one_superuser(
    db_async: AsyncSession,
) -> None:
    admin, admin_token = await _staff_superuser(db_async)
    target, _ = await _staff_superuser(db_async)
    await _keep_only(db_async, [admin.id, target.id])

    outcomes = await asyncio.wait_for(
        asyncio.gather(
            _offboard(admin.id, target.id, admin_token), _deactivate(admin.id)
        ),
        30,
    )

    assert sorted(outcomes) == ["done", "refused"]
    assert len(await _active_superusers(db_async)) == 1
