"""The eRegister journey's helper refuses anything but the throwaway stack (#3071)."""

import importlib.util
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "e2e_wis2.py"
OK = {
    "environment": "local",
    "postgres_server": "127.0.0.1",
    "postgres_db": "grenmet_e2e",
    "ci": False,
    "project_name": "Barrels Grenada (browser journeys)",
    "register_url": "postgresql://app:changethis@127.0.0.1:5432/barrels_e2e_eregister",
    "incoming_dir": "/tmp/barrels-e2e-wis2-incoming",
}


def load() -> ModuleType:
    spec = importlib.util.spec_from_file_location("e2e_wis2", SCRIPT)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_throwaway_stack_is_accepted() -> None:
    load().check_throwaway(**OK)


@pytest.mark.parametrize(
    "change",
    [
        {"environment": "production"},
        {"project_name": "Barrels Grenada"},
        {"postgres_server": "db.example.com"},
        {
            "register_url": "postgresql://app:x@db.example.com:5432/barrels_e2e_eregister"
        },
        # What `pnpm start` creates on 127.0.0.1:5432 for a developer.
        {"register_url": "postgresql://app:x@127.0.0.1:5432/eregister"},
        {"register_url": "postgresql://app:x@127.0.0.1:5432/app"},
        {"postgres_db": "app"},
        {"postgres_db": "postgres"},
        {"postgres_db": "grenmet"},
        {"incoming_dir": "/srv/wis2box/data/incoming"},
        {"incoming_dir": "/tmp"},
        {"incoming_dir": None},
    ],
)
def test_anything_else_is_refused(change: dict[str, str | None]) -> None:
    with pytest.raises(SystemExit):
        load().check_throwaway(**{**OK, **change})


def test_the_application_database_app_is_accepted_only_in_ci() -> None:
    module = load()
    module.check_throwaway(**{**OK, "postgres_db": "app", "ci": True})
    with pytest.raises(SystemExit):
        module.check_throwaway(**{**OK, "postgres_db": "app", "ci": False})


def test_a_drop_that_is_a_symlink_or_a_file_is_refused(tmp_path: Path) -> None:
    module = load()
    module.check_drop_directory(str(tmp_path / "absent"))
    module.check_drop_directory(str(tmp_path))
    target = tmp_path / "real"
    target.mkdir()
    link = tmp_path / "link"
    link.symlink_to(target)
    with pytest.raises(SystemExit):
        module.check_drop_directory(str(link))
    plain = tmp_path / "file"
    plain.write_text("x")
    with pytest.raises(SystemExit):
        module.check_drop_directory(str(plain))
