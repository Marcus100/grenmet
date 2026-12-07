"""What the feature_flags module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="feature_flags",
    permissions=(
        # Platform — feature flags (ADR-0020)
        PermissionDef(
            "feature_flags.manage",
            "Create, change and delete feature flags and their audience rules",
        ),
    ),
)
