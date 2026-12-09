"""Seed the CAP approval policy of the warning journey (#3070, ADR-0081 step 5).

The warning desk refuses "Request review" until the ``cap`` approval policy
exists (``cap.service.submit_alert``). Production gets it from the initial setup;
a throwaway journey database has no such setup, so this writes the one row, with
self-approval allowed as for GMS forecasters (``src/cap/AGENTS.md``). It is
idempotent and runs only against a database on this machine.

Run from apps/api/fastapi (scripts/verification/e2e-api.sh prepare does):
    uv run --frozen --package fast-back python scripts/seed_e2e_cap.py
"""

import logging

from sqlalchemy.orm import Session

from src.baseline.models import ApprovalPolicy
from src.config import settings
from src.database import engine

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logger = logging.getLogger("seed_e2e_cap")

LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}


def main() -> None:
    if settings.ENVIRONMENT != "local":
        raise SystemExit("seed_e2e_cap.py only runs against a local database")
    if settings.POSTGRES_SERVER not in LOCAL_HOSTS:
        raise SystemExit("seed_e2e_cap.py only runs against a database on this machine")
    with Session(engine) as session:
        policy = session.get(ApprovalPolicy, "cap")
        if policy is None:
            policy = ApprovalPolicy(key="cap")
        policy.allow_self_approval = True
        policy.require_distinct_approvers = False
        session.add(policy)
        session.commit()
    logger.info("CAP approval policy ready")


if __name__ == "__main__":
    main()
