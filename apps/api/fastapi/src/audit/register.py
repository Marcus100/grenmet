"""What the audit module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="audit",
    permissions=(
        # Platform — change history and notifications
        PermissionDef(
            "audit.view_sensitive",
            "See the values of sensitive fields (medical, address, contact) in change history",
        ),
        PermissionDef(
            "audit.entries.read",
            "Read the global audit log for the admin audit screen; sensitive values stay masked unless audit.view_sensitive is held",
        ),
    ),
)
