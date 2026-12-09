"""What the salesbus module adds to the app (ADR-0031 manifest).

Import paths only: ``src.database`` reads this file (see ``src/domain_manifest.py``).
The tables stay in the ``commerce`` schema (declared here too) and the permission keys stay declared
in ``src/commerce/register.py`` (``commerce.vans.*``, ``app.salesbus.access``).
"""

from src.domain_manifest import Domain, Mount

DOMAIN = Domain(
    name="salesbus",
    mounts=(Mount("salesbus.org", "src.salesbus.router:router"),),
    schemas=("commerce",),
    model_modules=("src.salesbus.models",),
)
