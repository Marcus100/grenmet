"""What the aviationmet module adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

_ENTITLEMENT = "aviationmet"

DOMAIN = Domain(
    name="aviationmet",
    mounts=(Mount("aviationmet.org", "src.aviationmet.router:router"),),
    schemas=("aviationmet",),
    model_modules=("src.aviationmet.models",),
    registrations=("src.aviationmet.audit",),
    permissions=(
        # API key scopes (ADR-0029) every product has; no route takes an API key yet.
        PermissionDef(
            "aviationmet.read",
            "API key: read Barrels Aviation Met data",
            binding="organisation",
            entitlement=_ENTITLEMENT,
        ),
        PermissionDef(
            "aviationmet.write",
            "API key: change Barrels Aviation Met data",
            binding="organisation",
            entitlement=_ENTITLEMENT,
        ),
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
    ),
)
