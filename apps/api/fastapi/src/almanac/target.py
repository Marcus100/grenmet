"""Which database an almanac script is about to write, and the guard against a wrong one.

The yearly astronomy build and the tide import write to whatever database the
shell's settings point at. Before writing they print the host and database. Unless
``ENVIRONMENT=local`` on a local host, the run needs ``--confirm-host <host>`` with the
same name, so a shell that happens to hold production settings cannot load data by
accident.

No confirmation is needed only when ``ENVIRONMENT`` is ``local`` AND the host is one
of this machine's hosts. The Compose service name ``db`` is also production's host, so
the host alone never decides (#2210).
"""

from src.config import settings

LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "db", "postgres"})


class TargetNotConfirmedError(Exception):
    """The script would write to a non-local database without confirmation."""


def describe_target() -> tuple[str, str]:
    """The host and database name the scripts will write to."""
    return settings.POSTGRES_SERVER, settings.POSTGRES_DB


def require_confirmed(host: str, confirm_host: str | None) -> None:
    """Return early only for ``ENVIRONMENT=local`` on a local host; otherwise refuse
    unless ``confirm_host`` names ``host`` exactly."""
    if settings.ENVIRONMENT == "local" and host in LOCAL_HOSTS:
        return
    if confirm_host != host:
        raise TargetNotConfirmedError(
            f"refusing to write to {host} ({settings.ENVIRONMENT}): "
            f"pass --confirm-host {host} to confirm"
        )
