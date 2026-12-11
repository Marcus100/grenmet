"""Roles an organisation administrator may assign (#3424, B3).

The list is the delegation rule made visible: ordinary roles only, each within the
caller's own access in that organisation. It never lists a role the caller could
not grant, so reading it widens nothing.
"""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from src.auth.delegation import DELEGATABLE_ROLES, ordinary_role, permission_keys
from src.auth.models import Role, RoleAssignmentScope, User
from src.auth.organisation_scope import require_organisation_permission
from src.auth.policy import _active_assignments

READ_KEY = "auth.roles.read"


async def _grantor_keys(
    session: AsyncSession, actor: User, organisation_id: str
) -> set[str]:
    """Keys of the actor's organisation-wide assignments that hold ``user.manage``.

    The same sources ``assignments.delegation_authority`` accepts for a grant (a
    department assignment is narrower than this list and is left out).
    """
    roles = {r.id: r for r in actor.roles}
    keys: set[str] = set()
    for assignment in await _active_assignments(session=session, user_id=actor.id):
        role = roles.get(assignment.role_id)
        if (
            role is None
            or assignment.organisation_id != organisation_id
            or assignment.scope != RoleAssignmentScope.ALL
            or assignment.authority_assignment_id
        ):
            continue
        held = permission_keys(role)
        if "user.manage" in held:
            keys |= held
    return keys


async def assignable_roles(
    session: AsyncSession, actor: User, organisation_id: str
) -> list[Role]:
    """Ordinary roles ``actor`` may assign in ``organisation_id`` (403 without the key)."""
    await require_organisation_permission(session, actor, organisation_id, READ_KEY)
    candidates = [
        role
        for role in (
            await session.scalars(
                select(Role)
                .where(Role.name.in_(DELEGATABLE_ROLES))
                .options(selectinload(Role.permissions))
                .order_by(Role.name)
            )
        ).all()
        if ordinary_role(role)
    ]
    if actor.is_superuser:
        return candidates
    ceiling = await _grantor_keys(session, actor, organisation_id)
    return [role for role in candidates if permission_keys(role) <= ceiling]
