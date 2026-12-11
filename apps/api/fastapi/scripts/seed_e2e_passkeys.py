"""Seed the two feature flags of the passkey journey (#3096, ADR-0082).

``passkeys`` opens the passkey routes and ``passkeys-pilot`` lets any account
register one (outside the pilot only staff and named users may). Both are on for
everyone, restricted to the ``local`` environment, so they can never be on
anywhere else. Production creates its own flags in admin. It is idempotent and
runs only against a database on this machine.

Run from apps/api/fastapi (scripts/verification/e2e-api.sh prepare does):
    uv run --frozen --package fast-back python scripts/seed_e2e_passkeys.py
"""

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from src.config import settings
from src.database import engine
from src.feature_flags.keys import PASSKEYS, PASSKEYS_PILOT
from src.feature_flags.models import FeatureFlag

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("seed_e2e_passkeys")

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
AUDIENCE = {"everyone": True, "environments": ["local"]}
FLAGS = {
    PASSKEYS: "Passkey routes (browser journeys only)",
    PASSKEYS_PILOT: "Passkey pilot, open to everyone (browser journeys only)",
}


def main() -> None:
    if settings.ENVIRONMENT != "local":
        raise SystemExit("seed_e2e_passkeys.py only runs against a local database")
    if settings.POSTGRES_SERVER not in LOCAL_HOSTS:
        raise SystemExit(
            "seed_e2e_passkeys.py only runs against a database on this machine"
        )
    with Session(engine) as session:
        for key, description in FLAGS.items():
            flag = session.scalar(select(FeatureFlag).where(FeatureFlag.key == key))
            if flag is None:
                flag = FeatureFlag(key=key)
            flag.description = description
            flag.enabled = True
            flag.audience = dict(AUDIENCE)
            session.add(flag)
        session.commit()
    logger.info("passkey flags ready")


if __name__ == "__main__":
    main()
