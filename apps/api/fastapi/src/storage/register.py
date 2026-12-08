"""What the storage module adds to the app (ADR-0031 manifest).

Routers only so far (#2873): any models and registrations are still
wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount

DOMAIN = Domain(
    name="storage",
    mounts=(
        Mount("storage.weather_images", "src.storage.router:router"),
        Mount("storage.uploads", "src.storage.uploads_router:router"),
    ),
)
