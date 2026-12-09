"""The rule that lets an older image run on a newer release's schema (#2063).

``is_ahead`` is shared by readiness and prestart; ``main`` is the command prestart
runs; ``scripts/prestart.sh`` must skip the main migration (and recording an older
lineage) when the database is ahead, and migrate as before otherwise.
"""

import asyncio
import os
import stat
from collections.abc import Iterator
from pathlib import Path
from unittest.mock import patch

import pytest

from src.operations import schema_release

HEADS = frozenset({"ours"})
KNOWN = frozenset({"ours", "older", "expand1"})
PRESTART = Path(__file__).resolve().parents[2] / "scripts" / "prestart.sh"
BASH = "/bin/bash"
SCRIPT = str(PRESTART)


@pytest.fixture
def this_image() -> Iterator[None]:
    """This image ships ``ours`` (head), ``older`` and ``expand1``."""
    with (
        patch.object(schema_release, "_migration_heads", return_value=HEADS),
        patch.object(schema_release, "_known_revisions", return_value=KNOWN),
    ):
        yield


def _ahead(
    *,
    current: frozenset[str] = frozenset({"newer"}),
    recorded_heads: frozenset[str] = frozenset({"newer"}),
    known_heads: int = 1,
    floors: tuple[str, ...] = (),
    recorded_known: bool = True,
) -> bool:
    return schema_release.is_ahead(
        current=current,
        recorded_heads=recorded_heads,
        known_heads=known_heads,
        floors=floors,
        recorded_known=recorded_known,
    )


@pytest.mark.usefixtures("this_image")
def test_a_finished_newer_release_that_descends_from_this_one_is_ahead() -> None:
    assert _ahead() is True
    # A contract floor this image knows does not change that.
    assert _ahead(floors=("expand1",)) is True


@pytest.mark.usefixtures("this_image")
def test_nothing_recorded_is_not_ahead() -> None:
    assert _ahead(recorded_heads=frozenset()) is False


@pytest.mark.usefixtures("this_image")
def test_a_newer_release_that_has_not_finished_migrating_is_not_ahead() -> None:
    assert _ahead(current=frozenset({"half"})) is False


@pytest.mark.usefixtures("this_image")
def test_this_images_own_heads_are_not_ahead() -> None:
    assert _ahead(current=HEADS, recorded_heads=HEADS) is False


@pytest.mark.usefixtures("this_image")
def test_a_release_that_does_not_descend_from_this_image_is_not_ahead() -> None:
    assert _ahead(known_heads=0) is False


@pytest.mark.usefixtures("this_image")
def test_an_incomplete_record_is_not_ahead() -> None:
    """The recorded heads are not known revisions: that release's record did not
    finish (or the tables were edited), so nothing it claims can be trusted."""
    assert _ahead(recorded_known=False) is False


@pytest.mark.usefixtures("this_image")
def test_a_contract_floor_this_image_does_not_know_is_not_ahead() -> None:
    """The image predates an expand whose contract may have dropped what it reads."""
    assert _ahead(floors=("expand2",)) is False


@pytest.mark.parametrize(("is_ahead", "code"), [(True, 0), (False, 1)])
def test_the_ahead_command_exits_0_only_when_ahead(is_ahead: bool, code: int) -> None:
    with (
        patch.object(schema_release, "create_engine"),
        patch.object(schema_release, "ahead", return_value=is_ahead),
    ):
        assert schema_release.main(["schema_release", "ahead"]) == code


def _stub(directory: Path, name: str, body: str) -> None:
    path = directory / name
    path.write_text("#!/bin/bash\n" + body)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)


async def _run_prestart(tmp_path: Path, *, ahead: bool) -> str:
    """Run prestart.sh with stub ``python`` and ``alembic`` that log their arguments."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log = tmp_path / "calls.log"
    ahead_code = 0 if ahead else 1
    _stub(
        bin_dir,
        "python",
        f'echo "python $*" >> "{log}"\n'
        f'if [ "$*" = "-m src.operations.schema_release ahead" ]; then exit {ahead_code}; fi\n'
        "exit 0\n",
    )
    _stub(bin_dir, "alembic", f'echo "alembic $*" >> "{log}"\nexit 0\n')
    env = {
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "ENVIRONMENT": "local",
        "HOME": str(tmp_path),
    }
    process = await asyncio.create_subprocess_exec(
        BASH,
        SCRIPT,
        cwd=PRESTART.parents[1],
        env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    output, _ = await process.communicate()
    assert process.returncode == 0, output.decode()
    return log.read_text()


async def test_prestart_skips_the_migration_and_the_record_when_ahead(
    tmp_path: Path,
) -> None:
    calls = await _run_prestart(tmp_path, ahead=True)
    assert "python -m src.operations.schema_release ahead" in calls
    assert "alembic upgrade head" not in calls
    assert "schema_release record" not in calls


async def test_prestart_migrates_and_records_when_not_ahead(tmp_path: Path) -> None:
    calls = await _run_prestart(tmp_path, ahead=False)
    lines = calls.splitlines()
    assert "alembic upgrade head" in lines
    assert "python -m src.operations.schema_release record" in lines
    assert lines.index("alembic upgrade head") < lines.index(
        "python -m src.operations.schema_release record"
    )
