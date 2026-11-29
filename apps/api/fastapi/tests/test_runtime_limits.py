"""Shutdown and idle timeouts that only work in the right order (#2068).

- Each arq worker's compose ``stop_grace_period`` must exceed its
  ``job_completion_wait``, or SIGKILL lands while jobs are still finishing.
- uvicorn's keep-alive must exceed Traefik's backend idle timeout, or Traefik can
  reuse a connection the API already closed (an occasional 502).
- Postgres gets a grace period too, so a deploy never SIGKILLs it mid-checkpoint.
"""

import re
from pathlib import Path

import yaml

from src.worker.main import WorkerSettings
from src.worker.nhc import NhcWorkerSettings

ROOT = Path(__file__).resolve().parents[4]
COMPOSE = ROOT / "infra" / "docker" / "docker-compose.deploy.yml"
DOCKERFILE = ROOT / "apps" / "api" / "fastapi" / "Dockerfile.prod"
#: Seconds left after the last job finishes, for arq and Redis to close.
SHUTDOWN_MARGIN = 10


def _services() -> dict[str, dict[str, object]]:
    data = yaml.safe_load(COMPOSE.read_text())
    services: dict[str, dict[str, object]] = data["services"]
    return services


def _seconds(value: object) -> int:
    match = re.fullmatch(r"(\d+)s", str(value))
    assert match, f"expected a value like '60s', got {value!r}"
    return int(match.group(1))


def test_each_worker_stops_after_its_jobs_can_finish() -> None:
    services = _services()
    for name, settings in (
        ("worker", WorkerSettings),
        ("nhc-worker", NhcWorkerSettings),
    ):
        grace = _seconds(services[name]["stop_grace_period"])
        assert grace >= settings.job_completion_wait + SHUTDOWN_MARGIN, name


def test_the_database_has_a_grace_period_and_is_spared_by_the_oom_killer() -> None:
    db = _services()["db"]
    assert _seconds(db["stop_grace_period"]) >= 60
    oom = db["oom_score_adj"]
    assert isinstance(oom, int)
    assert oom < 0


def test_the_api_keeps_connections_longer_than_traefik() -> None:
    flags = _services()["proxy"]["command"]
    assert isinstance(flags, list)
    [traefik_idle] = [
        flag.split("=", 1)[1]
        for flag in flags
        if str(flag).startswith(
            "--serversTransport.forwardingTimeouts.idleConnTimeout="
        )
    ]
    keep_alive = re.search(r'"--timeout-keep-alive", "(\d+)"', DOCKERFILE.read_text())
    assert keep_alive, "Dockerfile.prod must set --timeout-keep-alive"
    assert int(keep_alive.group(1)) > _seconds(traefik_idle)
