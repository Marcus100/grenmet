"""Streamed and file responses give their database connections back first (#2599).

A request-scoped session closes only after the whole body has been sent, so a
slow download would keep a pool connection. These tests drive the application
as ASGI and read the number of checked-out connections each time a piece of the
body is sent; the count comes from the pool's own checkout and checkin events.
"""

import asyncio
from collections.abc import AsyncGenerator, Callable, Iterator, MutableMapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest
from PIL import Image
from sqlalchemy import Engine, event
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from src.database import async_engine
from src.main import app
from src.wxwatch.config import wxwatch_settings
from src.wxwatch.dependencies import get_session
from tests.wxwatch.test_assets import seed_asset
from tests.wxwatch.test_gallery import image_database as image_database


@dataclass
class Held:
    """Connections checked out of one pool since the watch started."""

    now: int = 0
    peak: int = 0

    def out(self, *_: object) -> None:
        self.now += 1
        self.peak = max(self.peak, self.now)

    def back(self, *_: object) -> None:
        self.now -= 1


@contextmanager
def watch(engine: AsyncEngine) -> Iterator[Held]:
    pool = engine.sync_engine.pool
    held = Held()
    event.listen(pool, "checkout", held.out)
    event.listen(pool, "checkin", held.back)
    try:
        yield held
    finally:
        event.remove(pool, "checkout", held.out)
        event.remove(pool, "checkin", held.back)


@dataclass
class Sent:
    status: int = 0
    body: bytes = b""
    #: One reading per piece of the body, taken as that piece is sent.
    held_during_body: list[int] = field(default_factory=list)


async def get(path: str, headers: dict[str, str], held: Callable[[], int]) -> Sent:
    """GET ``path`` from the application and read ``held`` as each body piece is sent."""
    sent = Sent()
    requested = False

    async def receive() -> dict[str, Any]:
        nonlocal requested
        if not requested:
            requested = True
            return {"type": "http.request", "body": b"", "more_body": False}
        # The client stays connected for the whole download.
        await asyncio.Event().wait()
        raise AssertionError("unreachable")

    async def send(message: MutableMapping[str, Any]) -> None:
        if message["type"] == "http.response.start":
            sent.status = message["status"]
        elif message["type"] == "http.response.body":
            sent.held_during_body.append(held())
            sent.body += message.get("body", b"")

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.4"},
        "http_version": "1.1",
        "method": "GET",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "root_path": "",
        "query_string": b"",
        "headers": [
            (b"host", b"test"),
            *(
                (name.lower().encode(), value.encode())
                for name, value in headers.items()
            ),
        ],
        "client": ("127.0.0.1", 50000),
        "server": ("test", 80),
    }
    await app(scope, receive, send)
    return sent


@pytest.fixture
async def weather_pool(
    image_database: None, weather_engine: Engine
) -> AsyncGenerator[AsyncEngine]:
    """The weather image database behind ``ImageSession``, on an engine the test can watch."""
    assert image_database is None
    engine = create_async_engine(
        weather_engine.url.set(drivername="postgresql+asyncpg"), poolclass=NullPool
    )
    sessions = async_sessionmaker(engine)

    async def tracked() -> AsyncGenerator[Any]:
        async with sessions() as session:
            yield session

    previous = app.dependency_overrides[get_session]
    app.dependency_overrides[get_session] = tracked
    try:
        yield engine
    finally:
        app.dependency_overrides[get_session] = previous
        await engine.dispose()


def _picture(path: Path) -> bytes:
    Image.new("RGB", (64, 64), "navy").save(path)
    return path.read_bytes()


async def test_archive_asset_streams_with_no_connection_held(
    weather_pool: AsyncEngine,
    weather_engine: Engine,
    superuser_token_headers_async: dict[str, str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(wxwatch_settings, "LOCAL_ASSET_ROOTS", {"nhc-local": tmp_path})
    data = _picture(tmp_path / "picture.png")
    asset, _ = seed_asset(weather_engine, tmp_path, data)

    with watch(async_engine) as main, watch(weather_pool) as weather:
        sent = await get(
            f"/api/v1/wxwatch/assets/{asset}",
            superuser_token_headers_async,
            lambda: main.now + weather.now,
        )

    assert sent.status == 200
    assert sent.body == data
    # Sign-in read the main database and the route read the weather database...
    assert main.peak >= 1
    assert weather.peak >= 1
    # ...and both connections were back before the first byte left.
    assert sent.held_during_body
    assert set(sent.held_during_body) == {0}


async def test_weather_image_file_is_sent_with_no_connection_held(
    superuser_token_headers_async: dict[str, str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(wxwatch_settings, "LOCAL_IMAGES_DIR", tmp_path)
    (tmp_path / "goes19").mkdir()
    data = _picture(tmp_path / "goes19" / "frame.png")

    with watch(async_engine) as main:
        sent = await get(
            "/api/v1/wxwatch/images/goes19/frame.png",
            superuser_token_headers_async,
            lambda: main.now,
        )

    assert sent.status == 200
    assert sent.body == data
    assert main.peak >= 1
    assert sent.held_during_body
    assert set(sent.held_during_body) == {0}


async def test_public_satellite_file_is_sent_with_no_connection_held(
    weather_pool: AsyncEngine, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(wxwatch_settings, "LOCAL_IMAGES_DIR", tmp_path)
    data = _picture(tmp_path / "cloud.png")

    with watch(weather_pool) as weather:
        sent = await get("/api/v1/wxwatch/public/images/1", {}, lambda: weather.now)

    assert sent.status == 200
    assert sent.body == data
    assert weather.peak >= 1
    assert sent.held_during_body
    assert set(sent.held_during_body) == {0}


async def test_refusals_are_still_whole_error_responses(
    weather_pool: AsyncEngine,
    superuser_token_headers_async: dict[str, str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Sign-in and lookups run before the release, so a refusal is an error, not a cut stream."""
    monkeypatch.setattr(wxwatch_settings, "LOCAL_IMAGES_DIR", tmp_path)
    monkeypatch.setattr(wxwatch_settings, "LOCAL_ASSET_ROOTS", {"nhc-local": tmp_path})
    missing = "00000000-0000-4000-8000-000000000000"

    with watch(async_engine) as main, watch(weather_pool) as weather:

        def held() -> int:
            return main.now + weather.now

        signed_out_asset = await get(f"/api/v1/wxwatch/assets/{missing}", {}, held)
        signed_out_image = await get("/api/v1/wxwatch/images/goes19/a.png", {}, held)
        unknown_asset = await get(
            f"/api/v1/wxwatch/assets/{missing}", superuser_token_headers_async, held
        )
        unknown_image = await get(
            "/api/v1/wxwatch/images/goes19/a.png", superuser_token_headers_async, held
        )
        unknown_public = await get("/api/v1/wxwatch/public/images/99999", {}, held)

    assert signed_out_asset.status == 401
    assert signed_out_image.status == 401
    assert unknown_asset.status == 404
    assert b"Asset not found" in unknown_asset.body
    assert unknown_image.status == 404
    assert unknown_public.status == 404
