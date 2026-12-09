"""What the cases domain adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="cases",
    mounts=(Mount("cases.org", "src.cases.router:router"),),
    schemas=("cases",),
    model_modules=("src.cases.models",),
    registrations=(
        "src.cases.audit",
        "src.cases.record_links",
        "src.cases.notifications",
    ),
    permissions=(
        # Safety programme of the case engine (ADR-0069). Organisation keys; owners
        # and admins hold them all. API key scopes exist because every product has
        # them; no case route takes an API key.
        PermissionDef(
            "safety.read",
            "API key: read Barrels Safety data",
            binding="organisation",
            entitlement="safety",
        ),
        PermissionDef(
            "safety.write",
            "API key: change Barrels Safety data",
            binding="organisation",
            entitlement="safety",
        ),
        PermissionDef(
            "safety.cases.read",
            "Safety: read cases, risk assessments, corrective actions and the risk grid",
            binding="organisation",
            entitlement="safety",
        ),
        PermissionDef(
            "safety.cases.write",
            "Safety: report and work cases, assess risk, set and progress corrective actions",
            binding="organisation",
            entitlement="safety",
        ),
        PermissionDef(
            "safety.cases.approve",
            "Safety: accept a tolerable risk, verify corrective actions, close and reopen cases",
            binding="organisation",
            entitlement="safety",
        ),
        PermissionDef(
            "safety.settings.manage",
            "Safety: change the organisation's risk grid",
            binding="organisation",
            entitlement="safety",
        ),
        PermissionDef(
            "safety.team.manage",
            "Give organisation members safety roles you hold yourself",
            binding="organisation",
            entitlement="safety",
        ),
    ),
)
