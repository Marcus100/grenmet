"""What the notifications module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="notifications",
    permissions=(
        PermissionDef(
            "notifications.manage",
            "Configure organisation notifications: on/off, recipients, wording, timings",
        ),
    ),
)
