"""What the environmental module adds to the app (ADR-0031 manifest).

Routers only so far (#2873): any models and registrations are still
wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount

DOMAIN = Domain(
    name="environmental",
    mounts=(Mount("environmental.environmental", "src.environmental.router:router"),),
)
