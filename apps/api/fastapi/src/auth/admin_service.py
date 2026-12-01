"""Admin-zone logic for roles, plain role grants and the people list (ADR-0070).

Routers stay thin: admission, SQL listing and audit rows live here. Superuser-only
writes keep ``require_superuser_mfa`` in the router dependency.
"""

import uuid
from collections.abc import Sequence

from sqlalchemy import Select, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from src.audit import service as audit_service
from src.auth.admin_schemas import (
    AdminPersonOrganisation,
    AdminPersonPublic,
    AdminRolePublic,
    PersonStatus,
)
from src.auth.constants import (
    ERROR_INSUFFICIENT_PRIVILEGES,
    ERROR_ROLE_IN_USE,
    ERROR_ROLE_NOT_FOUND,
    ERROR_USER_NOT_FOUND,
)
from src.auth.models import (
    Role,
    User,
    UserRoleAssignment,
    UserRoleLink,
)
from src.auth.policy import require_permission
from src.exceptions import AppException, AuthorizationError, NotFoundError
from src.feature_flags import service as flag_service
from src.feature_flags.keys import ADMIN_CONSOLE_ROLES
from src.organisations.models import Membership, MembershipStatus, PlatformOrganisation
from src.utils.datetime import utc_now

PEOPLE_READ_PERMISSION = "user.read.all"
#: Audit entity for admin console reads and writes; ids and counts only.
AUDIT_ENTITY = "admin_console"


async def console_roles_enabled(session: AsyncSession) -> bool:
    return await flag_service.is_enabled(session, ADMIN_CONSOLE_ROLES)


async def require_people_reader(session: AsyncSession, user: User) -> None:
    """Flag off: superusers only. Flag on: holders of ``user.read.all`` (a superuser
    holds every global key)."""
    if not await console_roles_enabled(session):
        if not user.is_superuser:
            raise AuthorizationError(ERROR_INSUFFICIENT_PRIVILEGES)
        return
    require_permission(current_user=user, permission_key=PEOPLE_READ_PERMISSION)


async def _audit(
    session: AsyncSession,
    actor: User,
    *,
    action: str,
    entity_id: str,
    changes: dict[str, tuple[object, object]],
) -> None:
    audit_service.set_actor(session, actor.id)
    await audit_service.record_change(
        session,
        entity_type=AUDIT_ENTITY,
        entity_id=entity_id,
        record_type=AUDIT_ENTITY,
        record_id=entity_id,
        action=action,
        changes=changes,
    )


# Roles ----------------------------------------------------------------------


async def _role_public(
    session: AsyncSession, roles: Sequence[Role]
) -> list[AdminRolePublic]:
    ids = [role.id for role in roles]
    holders: dict[uuid.UUID, int] = {}
    if ids:
        rows = await session.execute(
            select(UserRoleLink.role_id, func.count())
            .where(UserRoleLink.role_id.in_(ids))
            .group_by(UserRoleLink.role_id)
        )
        holders = {row[0]: row[1] for row in rows.all()}
    return [
        AdminRolePublic(
            id=role.id,
            name=role.name,
            description=role.description,
            created_at=role.created_at,
            updated_at=role.updated_at,
            permission_keys=sorted(p.key for p in role.permissions),
            holder_count=holders.get(role.id, 0),
        )
        for role in roles
    ]


async def list_roles(
    session: AsyncSession, *, skip: int, limit: int
) -> tuple[list[AdminRolePublic], int]:
    total = await session.scalar(select(func.count()).select_from(Role)) or 0
    roles = (
        await session.scalars(
            select(Role)
            .options(selectinload(Role.permissions))
            .order_by(Role.name)
            .offset(skip)
            .limit(limit)
        )
    ).all()
    return await _role_public(session, roles), total


async def get_role(session: AsyncSession, role_id: uuid.UUID) -> AdminRolePublic:
    role = await session.scalar(
        select(Role).where(Role.id == role_id).options(selectinload(Role.permissions))
    )
    if role is None:
        raise NotFoundError(ERROR_ROLE_NOT_FOUND)
    return (await _role_public(session, [role]))[0]


async def record_role_write(
    session: AsyncSession, actor: User, *, action: str, role_id: uuid.UUID, name: str
) -> None:
    await _audit(
        session,
        actor,
        action=action,
        entity_id=str(role_id),
        changes={"role": (None, name)},
    )
    await session.commit()


async def ensure_role_deletable(session: AsyncSession, role_id: uuid.UUID) -> None:
    """Refuse while any plain link or organisation assignment still holds the role."""
    links = await session.scalar(
        select(func.count())
        .select_from(UserRoleLink)
        .where(UserRoleLink.role_id == role_id)
    )
    assigned = await session.scalar(
        select(func.count())
        .select_from(UserRoleAssignment)
        .where(UserRoleAssignment.role_id == role_id)
    )
    if (links or 0) + (assigned or 0) > 0:
        raise AppException(ERROR_ROLE_IN_USE, 400)


# Plain role links -------------------------------------------------------------


async def _user_and_role(
    session: AsyncSession, user_id: uuid.UUID, role_id: uuid.UUID
) -> tuple[User, Role]:
    user = await session.get(User, user_id)
    if user is None:
        raise NotFoundError(ERROR_USER_NOT_FOUND)
    role = await session.get(Role, role_id)
    if role is None:
        raise NotFoundError(ERROR_ROLE_NOT_FOUND)
    return user, role


async def grant_role_link(
    session: AsyncSession, actor: User, *, user_id: uuid.UUID, role_id: uuid.UUID
) -> None:
    """Idempotent plain ``user_role`` link: no employment record or organisation
    needed (ADR-0070 section 1)."""
    _, role = await _user_and_role(session, user_id, role_id)
    existing = await session.get(UserRoleLink, (user_id, role_id))
    if existing is None:
        session.add(UserRoleLink(user_id=user_id, role_id=role_id))
        await _audit(
            session,
            actor,
            action="role_grant",
            entity_id=str(user_id),
            changes={"role": (None, role.name)},
        )
        await session.commit()


async def revoke_role_link(
    session: AsyncSession, actor: User, *, user_id: uuid.UUID, role_id: uuid.UUID
) -> None:
    _, role = await _user_and_role(session, user_id, role_id)
    existing = await session.get(UserRoleLink, (user_id, role_id))
    if existing is not None:
        await session.delete(existing)
        await _audit(
            session,
            actor,
            action="role_revoke",
            entity_id=str(user_id),
            changes={"role": (role.name, None)},
        )
        await session.commit()


async def record_assignment_write(
    session: AsyncSession,
    actor: User,
    *,
    action: str,
    user_id: uuid.UUID,
    role_id: uuid.UUID,
    organisation_id: str | None,
) -> None:
    await _audit(
        session,
        actor,
        action=action,
        entity_id=str(user_id),
        changes={
            "role_id": (None, str(role_id)),
            "organisation_id": (None, organisation_id),
        },
    )
    await session.commit()


# People ---------------------------------------------------------------------


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _people_statement(
    search: str | None, status: PersonStatus | None
) -> Select[tuple[User]]:
    statement = select(User)
    if search:
        pattern = f"%{_escape_like(search.strip().lower())}%"
        statement = statement.where(
            or_(
                func.lower(User.email).like(pattern, escape="\\"),
                func.lower(User.username).like(pattern, escape="\\"),
                func.lower(User.first_name).like(pattern, escape="\\"),
                func.lower(User.last_name).like(pattern, escape="\\"),
                func.lower(User.first_name + " " + User.last_name).like(
                    pattern, escape="\\"
                ),
            )
        )
    if status == "inactive":
        statement = statement.where(User.is_active.is_(False))
    elif status == "pending":
        statement = statement.where(
            User.is_active.is_(True), User.registration_pending.is_(True)
        )
    elif status == "active":
        statement = statement.where(
            User.is_active.is_(True), User.registration_pending.is_(False)
        )
    return statement


def _status(user: User) -> PersonStatus:
    if not user.is_active:
        return "inactive"
    return "pending" if user.registration_pending else "active"


async def list_people(
    session: AsyncSession,
    actor: User,
    *,
    search: str | None,
    status: PersonStatus | None,
    skip: int,
    limit: int,
) -> tuple[list[AdminPersonPublic], int]:
    """People across every organisation. Search, count and paging run in SQL; the
    organisations and roles of the page are fetched in two batched queries."""
    base = _people_statement(search, status)
    total = await session.scalar(select(func.count()).select_from(base.subquery())) or 0
    users = (
        await session.scalars(
            base.order_by(User.created_at.desc(), User.id).offset(skip).limit(limit)
        )
    ).all()
    ids = [user.id for user in users]
    organisations: dict[uuid.UUID, list[AdminPersonOrganisation]] = {}
    role_names: dict[uuid.UUID, set[str]] = {}
    if ids:
        member_rows = await session.execute(
            select(Membership, PlatformOrganisation.name)
            .join(
                PlatformOrganisation,
                PlatformOrganisation.id == Membership.organisation_id,
            )
            .where(
                Membership.user_id.in_(ids),
                Membership.status != MembershipStatus.REMOVED.value,
            )
            .order_by(PlatformOrganisation.name)
        )
        for membership, name in member_rows.all():
            organisations.setdefault(membership.user_id, []).append(
                AdminPersonOrganisation(
                    organisation_id=membership.organisation_id,
                    name=name,
                    membership_role=membership.role,
                    membership_status=membership.status,
                )
            )
        link_rows = await session.execute(
            select(UserRoleLink.user_id, Role.name)
            .join(Role, Role.id == UserRoleLink.role_id)
            .where(UserRoleLink.user_id.in_(ids))
        )
        now = utc_now()
        assignment_rows = await session.execute(
            select(UserRoleAssignment.user_id, Role.name)
            .join(Role, Role.id == UserRoleAssignment.role_id)
            .where(
                UserRoleAssignment.user_id.in_(ids),
                or_(
                    UserRoleAssignment.effective_to.is_(None),
                    UserRoleAssignment.effective_to > now,
                ),
            )
        )
        for user_id, name in [*link_rows.all(), *assignment_rows.all()]:
            role_names.setdefault(user_id, set()).add(name)
    people = [
        AdminPersonPublic(
            id=user.id,
            full_name=user.full_name,
            email=user.email,
            status=_status(user),
            is_superuser=user.is_superuser,
            organisations=organisations.get(user.id, []),
            role_names=sorted(role_names.get(user.id, set())),
            created_at=user.created_at,
            last_login_at=user.last_login_at,
        )
        for user in users
    ]
    # One entry per read: ids and counts only, never the search text or any person.
    await _audit(
        session,
        actor,
        action="people_read",
        entity_id="people",
        changes={
            "returned": (None, len(people)),
            "searched": (None, bool(search)),
        },
    )
    await session.commit()
    return people, total
