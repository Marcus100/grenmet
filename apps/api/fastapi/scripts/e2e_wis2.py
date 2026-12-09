"""WIS2 side of the eRegister browser journey (#3071, ADR-0081 step 5).

The journeys stack has no wis2box and no worker. Two steps stand in for them,
both only against a database on this machine:

    create-database  creates the separate eRegister database if it is missing
                     (``scripts/verification/e2e-api.sh prepare`` then migrates it);
    reset            empties the register's observations and the send log, so a
                     retry or a second run starts clean (the station list stays);
    drain            runs the worker's transfer job once, so every queued WIS2
                     file lands in ``WIS2BOX_INCOMING_DIR``, the recording stub
                     that stands in for the wis2box incoming data. Nothing is
                     ever sent to a real wis2box or MQTT broker. Prints the
                     number of files handled, then the directory.

Run from apps/api/fastapi (the journey and e2e-api.sh do):
    uv run --frozen --package fast-back python scripts/e2e_wis2.py drain
"""

import asyncio
import sys

import psycopg
from psycopg import sql
from sqlalchemy.engine import make_url

from src.config import settings
from src.eregister.config import eregister_settings, wis2box_settings

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}


def _refuse_unless_local() -> None:
    if settings.ENVIRONMENT != "local":
        raise SystemExit("e2e_wis2.py only runs with ENVIRONMENT=local")
    if settings.POSTGRES_SERVER not in LOCAL_HOSTS:
        raise SystemExit("e2e_wis2.py only runs against a database on this machine")
    url = make_url(eregister_settings.DATABASE_URL or "")
    if url.host not in LOCAL_HOSTS:
        raise SystemExit("e2e_wis2.py only runs against a database on this machine")
    if wis2box_settings.sink != "dir":
        raise SystemExit("e2e_wis2.py needs WIS2BOX_INCOMING_DIR (the recording stub)")


def create_database() -> None:
    _refuse_unless_local()
    url = make_url(eregister_settings.DATABASE_URL or "")
    name = url.database
    if not name or name in {"app", "postgres", "template0", "template1"}:
        raise SystemExit("The eRegister database must have its own name")
    with psycopg.connect(
        host=url.host,
        port=url.port,
        user=url.username,
        password=url.password,
        dbname="postgres",
        autocommit=True,
    ) as connection:
        exists = connection.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (name,)
        ).fetchone()
        if exists is None:
            connection.execute(
                sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name))
            )
    print(f"eRegister database {name} ready")


def reset() -> None:
    _refuse_unless_local()
    url = make_url(eregister_settings.DATABASE_URL or "")
    with psycopg.connect(
        host=url.host,
        port=url.port,
        user=url.username,
        password=url.password,
        dbname=url.database,
        autocommit=True,
    ) as connection:
        connection.execute(
            "TRUNCATE public.register_observations, observations.publish_gate,"
            " observations.publish_gate_decisions CASCADE"
        )
    with psycopg.connect(
        host=settings.POSTGRES_SERVER,
        port=settings.POSTGRES_PORT,
        user=settings.POSTGRES_USER,
        password=settings.POSTGRES_PASSWORD,
        dbname=settings.POSTGRES_DB,
        autocommit=True,
    ) as connection:
        connection.execute("DELETE FROM eregister_send")
    print("eRegister journey data cleared")


async def drain() -> None:
    _refuse_unless_local()
    from src.database import async_session_factory
    from src.eregister import publisher

    async with async_session_factory() as session:
        handled = await publisher.process_due_publications(session=session)
    print(handled)
    print(wis2box_settings.WIS2BOX_INCOMING_DIR)


def main() -> None:
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "create-database":
        create_database()
    elif command == "reset":
        reset()
    elif command == "drain":
        asyncio.run(drain())
    else:
        raise SystemExit("usage: e2e_wis2.py create-database|reset|drain")


if __name__ == "__main__":
    main()
