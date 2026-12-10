"""Refuse to start on a schema a newer release migrated past this image (#2073).

``scripts/prestart.sh`` runs ``python -m src.operations.rollback_preflight`` before any
migration. For every Alembic history prestart would migrate, it reads the
database's current revisions. A revision this image does not ship means a newer
release already migrated that database, so ``alembic upgrade head`` would fail
part-way through prestart. This exits 1 up front with one message, and nothing is
migrated.

The main database is also accepted when ``schema_release.ahead`` says a newer,
compatible release migrated it (#2063): prestart skips its migration in that case.
The other histories have no lineage record yet; per-database lineage is later work.
"""

import logging
import os
import sys
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from alembic.script import ScriptDirectory
from sqlalchemy import Connection, column, create_engine, select, table, text
from sqlalchemy.engine import make_url

from src import db_timeouts
from src.config import settings
from src.operations import schema_release

logger = logging.getLogger(__name__)

_FASTAPI_ROOT = Path(__file__).resolve().parents[2]
RUNBOOK_SECTION = "docs/operations/release-runbook.md (Rollback / redeploy)"


@dataclass(frozen=True)
class History:
    """One Alembic history prestart migrates, and how its database is reached."""

    name: str
    script_location: str
    version_table: str
    # The environment variable prestart checks; None for the main database.
    url_env: str | None


MAIN = History(
    name="main",
    script_location="alembic",
    version_table="alembic_version",
    url_env=None,
)
OTHERS = (
    History(
        "wxproducts",
        "src/wxproducts/migrations",
        "wxproducts_alembic_version",
        "WXPRODUCTS_DATABASE_URL",
    ),
    History(
        "wxwatch",
        "src/wxwatch/migrations",
        "wxwatch_alembic_version",
        "WXWATCH_DATABASE_URL",
    ),
    History(
        "eregister",
        "src/eregister/migrations",
        "eregister_alembic_version",
        "EREGISTER_DATABASE_URL",
    ),
    History(
        "janitorial",
        "src/janitorial/migrations",
        "janitorial_alembic_version",
        "JANITORIAL_DATABASE_URL",
    ),
    History(
        "transport",
        "src/transport/migrations",
        "transport_alembic_version",
        "TRANSPORT_DATABASE_URL",
    ),
)


@dataclass(frozen=True)
class Observed:
    """What one database holds, and what this image ships for its history."""

    history: History
    current: frozenset[str]
    known: frozenset[str]
    # Main only: a newer compatible release migrated this database (#2063).
    accepted_ahead: bool

    @property
    def unknown(self) -> frozenset[str]:
        return self.current - self.known


@cache
def known_revisions(script_location: str) -> frozenset[str]:
    """Every revision the history at ``script_location`` ships, heads and ancestors."""
    directory = ScriptDirectory(str(_FASTAPI_ROOT / script_location))
    return frozenset(rev.revision for rev in directory.walk_revisions())


def refusals(observed: Iterable[Observed]) -> list[Observed]:
    """The databases ahead of this image that prestart cannot migrate past."""
    return [o for o in observed if o.unknown and not o.accepted_ahead]


def refusal_message(refused: Sequence[Observed]) -> str:
    lines = [
        "Refusing to start: these databases are ahead of this image. A newer release "
        "has already migrated them, so this image is older than their schema. "
        "Nothing was migrated.",
    ]
    for observed in refused:
        revisions = ", ".join(sorted(observed.current))
        unknown = ", ".join(sorted(observed.unknown))
        lines.append(
            f"  - {observed.history.name}: at revision(s) {revisions}; "
            f"unknown to this image: {unknown}"
        )
    lines.append(
        "To recover, roll forward to a release that knows these revisions, or restore "
        f"the database(s) from backup as described in {RUNBOOK_SECTION}."
    )
    return "\n".join(lines)


def _current_revisions(connection: Connection, name: str) -> frozenset[str]:
    """The revisions in ``public.<name>``; empty when the database has no such table."""
    exists = connection.execute(
        text("SELECT to_regclass(:name) IS NOT NULL"),
        {"name": f"public.{name}"},
    ).scalar()
    if not exists:
        return frozenset()
    version = table(name, column("version_num"), schema="public")
    return frozenset(connection.execute(select(version.c.version_num)).scalars())


def observe(connection: Connection, history: History) -> Observed:
    is_main = history.url_env is None
    if is_main:
        known = schema_release._known_revisions()
    else:
        known = known_revisions(history.script_location)
    current = _current_revisions(connection, history.version_table)
    accepted_ahead = (
        is_main and bool(current - known) and schema_release.ahead(connection)
    )
    return Observed(
        history=history,
        current=current,
        known=known,
        accepted_ahead=accepted_ahead,
    )


def _configured() -> list[tuple[History, str]]:
    """Each database prestart migrates, with the URL it migrates against.

    Like prestart, an unset URL means that history is not migrated here (local
    development only; staging and production fail prestart for it).
    """
    configured = [(MAIN, str(settings.SQLALCHEMY_DATABASE_URI))]
    for history in OTHERS:
        raw = os.environ.get(history.url_env or "", "")
        if raw:
            configured.append((history, raw))
    return configured


def main() -> int:
    observed: list[Observed] = []
    for history, raw_url in _configured():
        url = make_url(raw_url)
        if url.get_backend_name() == "postgresql":
            url = url.set(drivername="postgresql+psycopg")
        engine = create_engine(
            url, connect_args=db_timeouts.sync_connect_args("script")
        )
        try:
            with engine.connect() as connection:
                observed.append(observe(connection, history))
        finally:
            engine.dispose()
    refused = refusals(observed)
    if refused:
        sys.stderr.write(refusal_message(refused) + "\n")
        return 1
    logger.info("Schema preflight passed for %d database(s)", len(observed))
    return 0


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    sys.exit(main())
