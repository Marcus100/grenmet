"""What the audit module adds to the app (ADR-0031 manifest).

Routers and permission keys so far (#2873): its models and registrations
are still wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="audit",
    mounts=(Mount("audit.audit", "src.audit.router:router"),),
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
