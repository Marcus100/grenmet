"""What the bookings module adds to the app (ADR-0031 manifest).

Permission keys only for now (#2883): its routers, models and
registrations are still wired in ``src/main.py`` and ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, PermissionDef

DOMAIN = Domain(
    name="bookings",
    permissions=(
        # Organisation API-key scopes (ADR-0029): the key is the scope.
        PermissionDef(
            "bookings.read",
            "API key: read Barrels Bookings data",
            binding="organisation",
        ),
        PermissionDef(
            "bookings.write",
            "API key: change Barrels Bookings data",
            binding="organisation",
        ),
        # Organisation-bound keys (ADR-0044): held inside one organisation through
        # its membership, never through a staff role.
        PermissionDef(
            "bookings.agenda.read",
            "Read the agenda and bookings",
            binding="organisation",
        ),
        PermissionDef(
            "bookings.bookings.manage",
            "Confirm, move, cancel and complete bookings",
            binding="organisation",
        ),
        PermissionDef(
            "bookings.deposits.manage",
            "Record a deposit paid to the business as received, and undo it",
            binding="organisation",
        ),
        PermissionDef(
            "bookings.settings.manage",
            "Change services, staff hours and booking settings",
            binding="organisation",
        ),
        PermissionDef(
            "bookings.team.manage",
            "Give organisation members Bookings roles you hold yourself",
            binding="organisation",
        ),
        PermissionDef("app.bookings.access", "Sign in to Barrels Bookings"),
        PermissionDef(
            "bookings.listing.approve",
            "Approve or withdraw a Barrels Bookings business on the public home page listing",
        ),
    ),
)
