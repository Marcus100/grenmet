"""The permission keys of the Barrels admin console (ADR-0070).

The console keys are the keys the ``console-*`` roles carry. The admin app reads the
ones a person holds from ``GET /auth/staff/me`` to show each page only to the people
whose key opens it. That is display only: every console route checks its own key (or
superuser) again in FastAPI.
"""

from src.auth.models import User
from src.auth.permissions import DEFAULT_ROLES

CONSOLE_ROLE_PREFIX = "console-"

#: Every key a console role carries, so the list cannot drift from the seeded roles.
CONSOLE_KEYS: frozenset[str] = frozenset(
    key
    for name, (_description, keys) in DEFAULT_ROLES.items()
    if name.startswith(CONSOLE_ROLE_PREFIX)
    for key in keys
)


def console_keys_of(user: User) -> list[str]:
    """The console keys ``user`` holds, sorted. A superuser holds every one.

    ``user.roles`` must hold the effective roles, which ``CurrentUser`` loads: live
    assignments and plain links, so ended employment already dropped them."""
    if user.is_superuser:
        return sorted(CONSOLE_KEYS)
    held = {permission.key for role in user.roles for permission in role.permissions}
    return sorted(held & CONSOLE_KEYS)
