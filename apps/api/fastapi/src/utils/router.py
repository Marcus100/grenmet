import logging
from functools import lru_cache
from pathlib import Path

import asyncpg
from alembic.script import ScriptDirectory
from fastapi import APIRouter, Depends, Response, status
from fastapi.concurrency import run_in_threadpool
from pydantic.networks import EmailStr
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from src.auth.dependencies import get_current_active_superuser
from src.dependencies import SessionDep
from src.email import generate_test_email, send_email
from src.models import Message, ReadinessUnavailable
from src.openapi_responses import AUTHENTICATED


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


async def _schema_ahead(session: SessionDep, current: frozenset[str]) -> bool:
    """A newer release migrated the database, and this image can run on it.

    Each release records its heads and every revision it ships after prestart
    migrates (``src/utils/schema_release.py``). The database is ahead when its
    revisions equal the recorded heads (that release finished migrating) and
    every head of this image is a known revision (that release descends from
    this one). A wrong, foreign or half-applied stamp fails one of the two.
    Old code keeps working on a newer schema because migrations are additive
    (``tests/test_migration_safety.py``)."""
    tables = await session.execute(
        text(
            "SELECT to_regclass('public.schema_release_head') IS NOT NULL "
            "AND to_regclass('public.schema_known_revision') IS NOT NULL"
        )
    )
    if not tables.scalar():
        return False
    recorded = frozenset(
        (
            await session.execute(
                text("SELECT revision FROM public.schema_release_head")
            )
        ).scalars()
    )
    if not recorded or recorded != current:
        return False
    heads = _migration_heads()
    known = await session.execute(
        text(
            "SELECT count(*) FROM public.schema_known_revision "
            "WHERE revision = ANY(:heads)"
        ),
        {"heads": sorted(heads)},
    )
    return known.scalar() == len(heads)


#: Logged once per process: a probe runs every 15 s.
_warned_schema_ahead = False


logger = logging.getLogger(__name__)


class SchemaMismatchError(RuntimeError):
    """Database schema is behind this release's migration heads."""


# Dependency-not-ready failures are an expected probe result, not an application
# error: answer 503 without raising so Sentry does not report every probe.
# Anything else (a bug in this handler) still propagates as a reported 500.
_NOT_READY_ERRORS = (
    SQLAlchemyError,
    # SQLAlchemy's asyncpg adapter does not wrap connect-time errors.
    asyncpg.PostgresError,
    asyncpg.InterfaceError,
    OSError,
    TimeoutError,
    SchemaMismatchError,
)

router = APIRouter(prefix="/utils", tags=["utils"])


@router.post(
    "/test-email/",
    dependencies=[Depends(get_current_active_superuser)],
    status_code=status.HTTP_201_CREATED,
    summary="Send a test email",
    description="Sends a test email to the requested address. This administrative endpoint requires an active superuser.",
    responses={**AUTHENTICATED},
)
async def test_email(email_to: EmailStr) -> Message:
    email_data = generate_test_email(email_to=email_to)
    await run_in_threadpool(
        send_email,
        email_to=email_to,
        subject=email_data.subject,
        html_content=email_data.html_content,
    )
    return Message(message="Test email sent")


@router.get(
    "/health-check/",
    summary="Liveness",
    description="Simple liveness probe; returns 200 if the process is running.",
)
async def health_check() -> bool:
    return True


@router.get(
    "/ready/",
    summary="Readiness",
    # 200 also when the schema is ahead of this release (an older image during a
    # deploy or a rollback): migrations are additive, expand then contract.
    description="Readiness probe; returns 200 if the app can reach the database, 503 otherwise.",
    responses={
        200: {"description": "Database reachable"},
        503: {
            "description": "Database unreachable or schema out of date",
            "model": ReadinessUnavailable,
        },
    },
)
async def ready(session: SessionDep, response: Response) -> dict[str, str]:
    global _warned_schema_ahead
    try:
        versions = await session.execute(
            text("SELECT version_num FROM alembic_version")
        )
        current = frozenset(versions.scalars())
        if current != _migration_heads():
            if await _schema_ahead(session, current):
                # A newer release migrated the database: this image is the old
                # one during a deploy, or the target of a rollback. Additive
                # migrations keep it working, so stay in rotation (break-test
                # audit, 28 Nov 2026: requiring an exact match turned every
                # migration deploy into 503s and made rollback impossible).
                if not _warned_schema_ahead:
                    _warned_schema_ahead = True
                    logger.warning("Database schema is ahead of this release")
            else:
                raise SchemaMismatchError("Schema behind this release")
        # Empty datasets are valid; these reads verify required schema and permissions.
        await session.execute(text('SELECT id FROM "user" LIMIT 0'))
        await session.execute(text("SELECT id FROM hr.department LIMIT 0"))
        return {"status": "ready"}
    except _NOT_READY_ERRORS as exc:
        logger.warning("Readiness check failed: %s", type(exc).__name__)
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        if isinstance(exc, SchemaMismatchError):
            return {"detail": "Database schema is behind this release"}
        return {"detail": "Database unreachable"}
