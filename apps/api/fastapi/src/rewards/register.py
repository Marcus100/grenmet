"""What the rewards module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="rewards",
    permissions=(
        # Platform — Barrels rewards
        PermissionDef(
            "rewards.manage",
            "Manage Barrels rewards: view all programmes, audited stamp adjustments, review flags",
        ),
        # Organisation API-key scopes (ADR-0029): the key is the scope.
        PermissionDef(
            "rewards.read", "API key: read Barrels Rewards data", binding="organisation"
        ),
        PermissionDef(
            "rewards.write",
            "API key: change Barrels Rewards data",
            binding="organisation",
        ),
    ),
)
