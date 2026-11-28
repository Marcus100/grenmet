import pytest
from fastapi import Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from src.utils.router import ready


@pytest.mark.asyncio
async def test_migrated_database_is_ready(db_async: AsyncSession) -> None:
    response = Response()
    assert await ready(db_async, response) == {"status": "ready"}
    assert response.status_code == 200


@pytest.mark.asyncio
async def test_wrong_revision_is_unavailable(db_async: AsyncSession) -> None:
    try:
        await db_async.execute(
            text("UPDATE alembic_version SET version_num = 'wrong-revision'")
        )
        response = Response()
        body = await ready(db_async, response)
        assert response.status_code == 503
        assert body == {"detail": "Database schema is behind this release"}
    finally:
        await db_async.rollback()


async def _stamp(
    db: AsyncSession, current: list[str], heads: list[str], known: list[str]
) -> None:
    """Pretend a release with ``heads`` and ``known`` revisions migrated to ``current``."""
    await db.execute(text("DELETE FROM alembic_version"))
    for revision in current:
        await db.execute(
            text("INSERT INTO alembic_version (version_num) VALUES (:r)"),
            {"r": revision},
        )
    await db.execute(text("DELETE FROM public.schema_release_head"))
    for revision in heads:
        await db.execute(
            text("INSERT INTO public.schema_release_head (revision) VALUES (:r)"),
            {"r": revision},
        )
    for revision in known:
        await db.execute(
            text(
                "INSERT INTO public.schema_known_revision (revision) VALUES (:r) "
                "ON CONFLICT DO NOTHING"
            ),
            {"r": revision},
        )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("current", "recorded_heads", "extra_known", "ready_expected"),
    [
        # A newer release descending from this one finished migrating.
        (["future2099"], ["future2099"], ["future2099"], True),
        # Same, but the newer release did not know this image's heads.
        (["future2099"], ["future2099"], [], False),
        # A stamp no release recorded (wrong or foreign).
        (["alien2099"], ["future2099"], ["future2099"], False),
        # Half-applied: the release has two heads, only one is in the database.
        (
            ["future2099"],
            ["future2099", "other2099"],
            ["future2099", "other2099"],
            False,
        ),
    ],
    ids=["newer-release", "not-descended", "foreign-stamp", "half-applied"],
)
async def test_schema_ahead_needs_a_recorded_newer_release(
    db_async: AsyncSession,
    current: list[str],
    recorded_heads: list[str],
    extra_known: list[str],
    ready_expected: bool,
) -> None:
    from src.utils.router import _migration_heads

    ours = sorted(_migration_heads()) if extra_known else []
    try:
        await _stamp(db_async, current, recorded_heads, [*ours, *extra_known])
        response = Response()
        body = await ready(db_async, response)
        if ready_expected:
            assert response.status_code == 200, body
            assert body == {"status": "ready"}
        else:
            assert response.status_code == 503, body
            assert body == {"detail": "Database schema is behind this release"}
    finally:
        await db_async.rollback()


@pytest.mark.asyncio
async def test_prestart_records_this_release(db_async: AsyncSession) -> None:
    """record() writes this release's heads and every revision it ships."""
    from src.utils.router import _known_revisions, _migration_heads
    from src.utils.schema_release import record

    try:
        await db_async.run_sync(lambda sync: record(sync.connection()))
        heads = frozenset(
            (
                await db_async.execute(
                    text("SELECT revision FROM public.schema_release_head")
                )
            ).scalars()
        )
        known = frozenset(
            (
                await db_async.execute(
                    text("SELECT revision FROM public.schema_known_revision")
                )
            ).scalars()
        )
        assert heads == _migration_heads()
        assert _known_revisions() <= known
    finally:
        await db_async.rollback()


@pytest.mark.asyncio
async def test_missing_required_table_is_unavailable(db_async: AsyncSession) -> None:
    try:
        await db_async.execute(
            text("SET LOCAL search_path TO missing_readiness_schema")
        )
        response = Response()
        body = await ready(db_async, response)
        assert response.status_code == 503
        assert body == {"detail": "Database unreachable"}
    finally:
        await db_async.rollback()


@pytest.mark.asyncio
async def test_unreachable_database_is_unavailable() -> None:
    engine = create_async_engine(
        "postgresql+asyncpg://unused:unused@127.0.0.1:1/unused",
        connect_args={"timeout": 1},
    )
    try:
        async with AsyncSession(engine) as session:
            response = Response()
            body = await ready(session, response)
            assert response.status_code == 503
            assert body == {"detail": "Database unreachable"}
    finally:
        await engine.dispose()
