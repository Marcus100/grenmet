"""What the operations module adds to the app (ADR-0031 manifest).

Health, readiness and the release checks that run before a deploy migrates
(#2999). URL prefix and OpenAPI tag stay ``/utils`` and ``utils``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount

DOMAIN = Domain(
    name="operations",
    mounts=(Mount("operations.utils", "src.operations.router:router"),),
)
