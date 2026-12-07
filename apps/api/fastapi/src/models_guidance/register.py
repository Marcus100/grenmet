"""What the models_guidance module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="models_guidance",
    permissions=(
        PermissionDef(
            "gmsdash.guidance.view",
            "Read raw model guidance meteograms without an organisation entitlement",
        ),
        PermissionDef(
            "gmsdash.access.review",
            "Review and decide GMS Dashboard organisation access requests",
        ),
    ),
)
