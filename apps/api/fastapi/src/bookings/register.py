"""What the bookings module adds to the app (ADR-0031 manifest).

Routers and permission keys so far (#2873): its models and registrations
are still wired in ``src/database.py``.
Import paths only: ``src.database`` reads this file (see
``src/domain_manifest.py``).
"""

from src.domain_manifest import Domain, Mount, PermissionDef

DOMAIN = Domain(
    name="bookings",
    mounts=(
        Mount("bookings.bookings", "src.bookings.router:router"),
        Mount("bookings.settings", "src.bookings.settings:router"),
    ),
    # Columns holding a storage upload id; the upload sweep keeps what they name.
    upload_references=(
        "src.bookings.models:BookingProfile.logo_file_id",
        "src.bookings.models:BookingProfile.cover_file_id",
        "src.bookings.models:GalleryPhoto.file_id",
    ),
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
