"""What the janitorial module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="janitorial",
    permissions=(
        # Janitorial — cleaning programme (admin portal, janitor app). Where a user
        # may act is further limited by building grants (src/janitorial/access.py).
        PermissionDef("janitorial.view", "View the janitorial admin portal"),
        PermissionDef(
            "janitorial.catalogue.manage",
            "Edit cleaning buildings, sections, areas and tasks",
        ),
        PermissionDef(
            "janitorial.staff.manage", "Manage the cleaning contractor and staff list"
        ),
        PermissionDef(
            "janitorial.shifts.manage", "Manage shift patterns, zones and staff rosters"
        ),
        PermissionDef(
            "janitorial.scope.manage",
            "Grant buildings to supervisors; act on every building",
        ),
        PermissionDef("janitorial.work", "Record cleaning work in the janitor app"),
        # Sign-in to apps/pwa/janitor (ADR-0079, #2891); held through janitor-member.
        PermissionDef("app.janitor.access", "Sign in to the Janitor app"),
    ),
)
