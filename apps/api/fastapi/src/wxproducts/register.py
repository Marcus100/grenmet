"""What the wxproducts module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="wxproducts",
    permissions=(
        # GMS tropical systems: renaming, linking, merging, closing or reopening a
        # tracked system (owner decision 29 Nov 2026). Separate from outlook access.
        PermissionDef(
            "wxproducts.systems.manage",
            "Rename, link NHC identifiers, merge, close or reopen a tracked tropical system (outlook access alone does not allow it)",
        ),
    ),
)
