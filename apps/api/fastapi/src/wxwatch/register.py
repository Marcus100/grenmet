"""What the wxwatch module adds to the app (ADR-0031 manifest).

Routers only so far (#2873): any models and registrations are still
wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount

DOMAIN = Domain(
    name="wxwatch",
    mounts=(
        Mount("wxwatch.wxwatch", "src.wxwatch.router:router"),
        Mount("wxwatch.public", "src.wxwatch.public_router:router"),
        Mount("wxwatch.nhc", "src.wxwatch.nhc_router:router"),
        Mount("wxwatch.ingestion", "src.wxwatch.ingestion:router"),
        Mount("wxwatch.weather_images", "src.wxwatch.image_router:router"),
    ),
)
