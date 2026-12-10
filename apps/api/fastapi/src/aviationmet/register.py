"""What the aviationmet module adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
"""

from src.aviationmet.event_names import EVENTS
from src.domain_manifest import Domain, Mount, PermissionDef, WorkerJob

_ENTITLEMENT = "aviationmet"

DOMAIN = Domain(
    name="aviationmet",
    mounts=(Mount("aviationmet.org", "src.aviationmet.router:router"),),
    events=EVENTS,
    schemas=("aviationmet",),
    model_modules=("src.aviationmet.models",),
    registrations=("src.aviationmet.audit",),
    # Issued warnings past their validity leave "issued" (every five minutes).
    jobs=(
        WorkerJob(
            "src.aviationmet.jobs:expire_warnings",
            cron={"minute": set(range(0, 60, 5))},
        ),
    ),
    permissions=(
        PermissionDef(
            "aviationmet.warnings.read",
            "Aviation met: read aerodrome and wind-shear warnings and their transmission log",
            binding="organisation",
            entitlement=_ENTITLEMENT,
        ),
        PermissionDef(
            "aviationmet.warnings.write",
            "Aviation met: draft and edit warnings",
            binding="organisation",
            entitlement=_ENTITLEMENT,
        ),
        PermissionDef(
            "aviationmet.warnings.check",
            "Aviation met: check another person's draft warning (second-person check)",
            binding="organisation",
            entitlement=_ENTITLEMENT,
        ),
        PermissionDef(
            "aviationmet.warnings.issue",
            "Aviation met: issue checked warnings and cancel issued ones",
            binding="organisation",
            entitlement=_ENTITLEMENT,
        ),
        PermissionDef(
            "aviationmet.team.manage",
            "Give organisation members aviation met roles you hold yourself",
            binding="organisation",
            entitlement=_ENTITLEMENT,
        ),
    ),
)
