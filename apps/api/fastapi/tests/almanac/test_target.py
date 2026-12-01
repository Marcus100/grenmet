"""The almanac scripts refuse a database outside ENVIRONMENT=local unless its host is
confirmed. The environment decides, never the host name: the Compose service name
``db`` is production's host too (#2210)."""

import pytest

from src.almanac.target import TargetNotConfirmedError, require_confirmed
from src.config import settings


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "db"])
def test_local_environment_needs_no_confirmation(
    host: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "ENVIRONMENT", "local")
    require_confirmed(host, None)


def test_remote_host_needs_its_name_repeated(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    with pytest.raises(TargetNotConfirmedError, match="--confirm-host db.prod"):
        require_confirmed("db.prod", None)
    with pytest.raises(TargetNotConfirmedError):
        require_confirmed("db.prod", "db.staging")
    require_confirmed("db.prod", "db.prod")


@pytest.mark.parametrize("environment", ["staging", "production"])
@pytest.mark.parametrize("host", ["db", "postgres", "localhost"])
def test_a_deployed_environment_needs_its_host_even_if_it_looks_local(
    environment: str, host: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "ENVIRONMENT", environment)
    with pytest.raises(TargetNotConfirmedError, match=f"--confirm-host {host}"):
        require_confirmed(host, None)
    require_confirmed(host, host)
