"""Record this release's migration lineage after prestart has migrated.

Run by ``scripts/prestart.sh`` once ``alembic upgrade head`` succeeds. It writes
the release's heads (replacing the previous release's) and adds every revision
it ships to the append-only known set, in one transaction. ``/utils/ready/`` in
an older image reads both to tell a newer release's schema from a wrong stamp
(``alembic/versions/2026-11-28_schema_release_lineage.py``).
"""

import logging

from sqlalchemy import Connection, create_engine, text

from src.config import settings
from src.utils.router import _known_revisions, _migration_heads

logger = logging.getLogger(__name__)


def record(connection: Connection) -> None:
    """Write this release's heads and revisions; the caller commits."""
    connection.execute(text("DELETE FROM public.schema_release_head"))
    for head in sorted(_migration_heads()):
        connection.execute(
            text("INSERT INTO public.schema_release_head (revision) VALUES (:r)"),
            {"r": head},
        )
    for revision in sorted(_known_revisions()):
        connection.execute(
            text(
                "INSERT INTO public.schema_known_revision (revision) VALUES (:r) "
                "ON CONFLICT (revision) DO NOTHING"
            ),
            {"r": revision},
        )


def main() -> None:
    engine = create_engine(str(settings.SQLALCHEMY_DATABASE_URI))
    try:
        with engine.begin() as connection:
            record(connection)
    finally:
        engine.dispose()
    logger.info("Recorded the release's migration lineage")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    main()
