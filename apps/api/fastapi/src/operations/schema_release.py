"""This release's migration lineage: record it after migrating, and test it.

``scripts/prestart.sh`` calls ``python -m src.operations.schema_release ahead`` first:
when a newer release has already migrated the database (a rollback, or the old
image restarting during a deploy) it exits 0 and prestart skips
``alembic upgrade head``, which would fail on the unknown revision. Otherwise
prestart migrates and then calls ``record``, which writes this release's heads
(replacing the previous release's), adds every revision it ships to the
append-only known set, and adds the expand revision of every contract migration
to the append-only floor, in one transaction. ``/utils/ready/`` in an older
image applies the same rule (``is_ahead``) to stay in rotation.
"""

import logging
import sys
from collections.abc import Iterable
from functools import lru_cache
from pathlib import Path

from alembic.script import ScriptDirectory
from sqlalchemy import Connection, create_engine, text

from src import db_timeouts
from src.config import settings

logger = logging.getLogger(__name__)


@lru_cache(maxsize=1)
def _script_directory() -> ScriptDirectory:
    return ScriptDirectory(str(Path(__file__).resolve().parents[2] / "alembic"))


@lru_cache(maxsize=1)
def _migration_heads() -> frozenset[str]:
    return frozenset(_script_directory().get_heads())


@lru_cache(maxsize=1)
def _known_revisions() -> frozenset[str]:
    """Every revision this release ships, heads and ancestors."""
    return frozenset(rev.revision for rev in _script_directory().walk_revisions())


LINEAGE_TABLES = (
    "public.schema_release_head",
    "public.schema_known_revision",
    "public.schema_contract_floor",
)


def contract_floor() -> frozenset[str]:
    """The expand revisions named by this release's contract migrations."""
    floors = set()
    for script in _script_directory().walk_revisions():
        marker = getattr(script.module, "CONTRACT", None)
        if isinstance(marker, dict) and isinstance(marker.get("expand_revision"), str):
            floors.add(marker["expand_revision"])
    return frozenset(floors)


def is_ahead(
    *,
    current: frozenset[str],
    recorded_heads: frozenset[str],
    known_heads: int,
    floors: Iterable[str],
    recorded_known: bool,
) -> bool:
    """The rule shared by prestart and readiness.

    A newer release finished migrating (the database's revisions equal its
    recorded heads), its record is complete (each recorded head is also a known
    revision, written in the same transaction), it descends from this image (all
    of this image's heads are known revisions), and this image is not older than
    any contract's expand step (it knows every floor revision)."""
    if not recorded_heads or recorded_heads != current or not recorded_known:
        return False
    if current == _migration_heads():
        return False
    if known_heads != len(_migration_heads()):
        return False
    return set(floors) <= _known_revisions()


def _lineage_present(connection: Connection) -> bool:
    checks = " AND ".join(f"to_regclass('{t}') IS NOT NULL" for t in LINEAGE_TABLES)
    return bool(connection.execute(text(f"SELECT {checks}")).scalar())


def ahead(connection: Connection) -> bool:
    """Whether a newer, compatible release has already migrated this database."""
    if not _lineage_present(connection):
        return False
    current = frozenset(
        connection.execute(
            text("SELECT version_num FROM public.alembic_version")
        ).scalars()
    )
    recorded = frozenset(
        connection.execute(
            text("SELECT revision FROM public.schema_release_head")
        ).scalars()
    )
    known = connection.execute(
        text(
            "SELECT count(*) FROM public.schema_known_revision "
            "WHERE revision = ANY(:heads)"
        ),
        {"heads": sorted(_migration_heads())},
    ).scalar()
    recorded_known = connection.execute(
        text(
            "SELECT count(*) FROM public.schema_known_revision "
            "WHERE revision = ANY(:heads)"
        ),
        {"heads": sorted(recorded)},
    ).scalar()
    floors = connection.execute(
        text("SELECT revision FROM public.schema_contract_floor")
    ).scalars()
    return is_ahead(
        current=current,
        recorded_heads=recorded,
        known_heads=int(known or 0),
        floors=list(floors),
        recorded_known=int(recorded_known or 0) == len(recorded),
    )


def record(connection: Connection) -> None:
    """Write this release's heads, revisions and contract floor; the caller commits."""
    connection.execute(text("DELETE FROM public.schema_release_head"))
    for head in sorted(_migration_heads()):
        connection.execute(
            text("INSERT INTO public.schema_release_head (revision) VALUES (:r)"),
            {"r": head},
        )
    known = text(
        "INSERT INTO public.schema_known_revision (revision) VALUES (:r) "
        "ON CONFLICT (revision) DO NOTHING"
    )
    for revision in sorted(_known_revisions()):
        connection.execute(known, {"r": revision})
    floor = text(
        "INSERT INTO public.schema_contract_floor (revision) VALUES (:r) "
        "ON CONFLICT (revision) DO NOTHING"
    )
    for revision in sorted(contract_floor()):
        connection.execute(floor, {"r": revision})


def main(argv: list[str]) -> int:
    command = argv[1] if len(argv) > 1 else "record"
    engine = create_engine(
        str(settings.SQLALCHEMY_DATABASE_URI),
        connect_args=db_timeouts.sync_connect_args("script"),
    )
    try:
        if command == "ahead":
            with engine.connect() as connection:
                result = ahead(connection)
            logger.info(
                "Database schema is %s",
                "ahead of this release" if result else "not ahead",
            )
            return 0 if result else 1
        with engine.begin() as connection:
            record(connection)
        logger.info("Recorded the release's migration lineage")
        return 0
    finally:
        engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    sys.exit(main(sys.argv))
