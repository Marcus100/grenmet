"""What the content_distribution module adds to the app (ADR-0031 manifest).

Routers only so far (#2873): any models and registrations are still
wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount

DOMAIN = Domain(
    name="content_distribution",
    mounts=(
        Mount(
            "content_distribution.content_distribution",
            "src.content_distribution.router:router",
        ),
    ),
)
