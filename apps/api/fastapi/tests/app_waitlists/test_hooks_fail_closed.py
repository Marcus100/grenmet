"""The app-open hooks are installed on the worker path and fail closed without them (#2998)."""

import subprocess
import sys
import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from src.notifications import dispatch
from src.subscriptions import list_hooks


def test_worker_startup_installs_the_hooks() -> None:
    """A fresh process that runs the worker's startup (as arq does) has the hooks."""
    code = (
        "import asyncio\n"
        "from src.worker import main\n"
        "asyncio.run(main.startup({}))\n"
        "from src.subscriptions import list_hooks\n"
        "assert list_hooks._mail_still_wanted, 'send-time check missing'\n"
        "assert list_hooks._on_unsubscribed, 'unsubscribe hook missing'\n"
        "assert 'app-open-barrels-shop' in list_hooks.MAILING_LISTS\n"
    )
    result = subprocess.run(  # noqa: S603 - fixed argv, no shell
        [sys.executable, "-c", code], capture_output=True, text=True, check=False
    )
    assert result.returncode == 0, result.stderr[-2000:]


async def test_app_open_mail_is_not_sent_without_its_hook(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(list_hooks, "_mail_still_wanted", [])
    key = f"app-open:barrels-shop:{uuid.uuid4()}"
    row = SimpleNamespace(dedupe_key=key)
    assert await dispatch._no_longer_wanted(db_async, row) is True  # type: ignore[arg-type]


async def test_other_mail_is_unchanged_without_the_hook(
    db_async: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(list_hooks, "_mail_still_wanted", [])
    assert await list_hooks.mail_still_wanted(db_async, "digest:2026-12-09:x") is True
    row = SimpleNamespace(dedupe_key="digest:2026-12-09:x")
    assert await dispatch._no_longer_wanted(db_async, row) is False  # type: ignore[arg-type]
