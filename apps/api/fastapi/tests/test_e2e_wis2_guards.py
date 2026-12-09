"""The eRegister journey's helper refuses anything but the throwaway stack (#3071)."""

import importlib.util
from pathlib import Path
from types import ModuleType

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "e2e_wis2.py"
OK = {
    "environment": "local",
    "postgres_server": "127.0.0.1",
    "project_name": "Barrels Grenada (browser journeys)",
    "register_url": "postgresql://app:changethis@127.0.0.1:5432/eregister",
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
        {"register_url": "postgresql://app:x@db.example.com:5432/eregister"},
        {"register_url": "postgresql://app:x@127.0.0.1:5432/app"},
        {"register_url": "postgresql://app:x@127.0.0.1:5432/eregister_dev"},
        {"incoming_dir": "/srv/wis2box/data/incoming"},
        {"incoming_dir": "/tmp"},
        {"incoming_dir": None},
    ],
)
def test_anything_else_is_refused(change: dict[str, str | None]) -> None:
    with pytest.raises(SystemExit):
        load().check_throwaway(**{**OK, **change})
