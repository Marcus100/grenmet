"""Which database an almanac script is about to write, and the guard against a wrong one.

The yearly astronomy build and the tide import write to whatever database the
shell's settings point at. Before writing they print the host and database. Outside
``ENVIRONMENT=local`` the run needs ``--confirm-host <host>`` with the same name, so
a shell that happens to hold production settings cannot load data by accident.

Locality comes from the environment, never the host name: the Compose service name
``db`` is also production's host (#2210).
"""

from src.config import settings


class TargetNotConfirmedError(Exception):
    """The script would write to a deployed database without confirmation."""


def describe_target() -> tuple[str, str]:
    """The host and database name the scripts will write to."""
    return settings.POSTGRES_SERVER, settings.POSTGRES_DB


def require_confirmed(host: str, confirm_host: str | None) -> None:
    """Outside ``ENVIRONMENT=local``, refuse unless ``confirm_host`` names ``host``
    exactly."""
    if settings.ENVIRONMENT == "local":
        return
    if confirm_host != host:
        raise TargetNotConfirmedError(
            f"refusing to write to {host} ({settings.ENVIRONMENT}): "
            f"pass --confirm-host {host} to confirm"
        )
