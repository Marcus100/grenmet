"""What the monitoring domain adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="monitoring",
    mounts=(Mount("monitoring.admin", "src.monitoring.router:router"),),
    permissions=(
        # Platform — monitoring (ingest freshness and email backlog; counts and times only).
        # No default role holds it: superusers read it, and staff gain it only by assignment.
        PermissionDef(
            "monitoring.freshness.read",
            "Read ingest freshness and the email outbox backlog for uptime monitors and the staff monitoring screen",
        ),
    ),
)
