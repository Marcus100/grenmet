#!/usr/bin/env bash
# The API that the browser journeys talk to (.github/workflows/e2e.yml, and
# locally: docs/web/development.md, "Browser journeys").
#
#   scripts/verification/e2e-api.sh prepare   # migrate, then seed what the journeys need
#   scripts/verification/e2e-api.sh serve     # run uvicorn in the foreground on :8000
#
# `prepare` runs the same prestart script the API container runs (migrations,
# the sign-in catalogue, the first superuser) and then the Babydoll bookings
# seed (and the eRegister register database, scripts/e2e_wis2.py), so the journeys use the repository's own seed data and nothing else.
# Values already in the environment win. The defaults are placeholders for a
# local database, never real credentials, and this script writes no env file.
set -euo pipefail

: "${PROJECT_NAME:=Barrels Grenada (browser journeys)}"
: "${ENVIRONMENT:=local}"
: "${SECRET_KEY:=test-secret-key-min-32-characters-long}"
: "${FIRST_SUPERUSER:=admin@example.com}"
: "${FIRST_SUPERUSER_PASSWORD:=changethis}"
: "${POSTGRES_SERVER:=127.0.0.1}"
: "${POSTGRES_PORT:=5432}"
: "${POSTGRES_USER:=app}"
: "${POSTGRES_PASSWORD:=changethis}"
: "${POSTGRES_DB:=app}"
: "${REDIS_URL:=redis://127.0.0.1:6379/0}"
: "${EMAILS_FROM_EMAIL:=test@example.com}"
: "${SMTP_HOST:=smtp.example.invalid}"
# The manage link in the seeded profile points at the bookings app under test.
: "${BOOKINGS_APP_URL:=http://localhost:3015}"
# The eRegister journey (apps/web/gaa-admin/e2e): the separate register database
# on the same local server, and a drop directory as the stand-in for the wis2box
# incoming data. Nothing is ever published to a real wis2box or MQTT broker.
: "${EREGISTER_DATABASE_URL:=postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${POSTGRES_SERVER}:${POSTGRES_PORT}/eregister}"
: "${WIS2BOX_INCOMING_DIR:=${RUNNER_TEMP:-${TMPDIR:-/tmp}}/barrels-e2e-wis2-incoming}"
export EREGISTER_DATABASE_URL WIS2BOX_INCOMING_DIR
export PROJECT_NAME ENVIRONMENT SECRET_KEY FIRST_SUPERUSER FIRST_SUPERUSER_PASSWORD \
  POSTGRES_SERVER POSTGRES_PORT POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB \
  REDIS_URL EMAILS_FROM_EMAIL SMTP_HOST BOOKINGS_APP_URL

# `prepare` migrates and creates a superuser with a known placeholder password, so
# it only ever runs against a database on this machine.
case "$POSTGRES_SERVER" in
  127.0.0.1 | localhost | ::1) ;;
  *)
    echo "e2e-api.sh: refusing POSTGRES_SERVER='$POSTGRES_SERVER'; only a local database (127.0.0.1, localhost) is allowed." >&2
    exit 2
    ;;
esac
if [[ "$ENVIRONMENT" != local ]]; then
  echo "e2e-api.sh: refusing ENVIRONMENT='$ENVIRONMENT'; only 'local' is allowed." >&2
  exit 2
fi

cd "$(dirname "$0")/../../apps/api/fastapi"
run=(uv run --frozen --package fast-back)

case "${1:-}" in
  prepare)
    # The register database must exist before prestart migrates it.
    "${run[@]}" python scripts/e2e_wis2.py create-database
    "${run[@]}" bash scripts/prestart.sh
    "${run[@]}" python -m src.bookings.seed
    ;;
  reset-wis2)
    # Empties the register's observations and the send log (the eRegister journey).
    exec "${run[@]}" python scripts/e2e_wis2.py reset
    ;;
  drain-wis2)
    # Runs the worker's WIS2 transfer once; prints the count, then the drop directory.
    exec "${run[@]}" python scripts/e2e_wis2.py drain
    ;;
  serve)
    exec "${run[@]}" uvicorn src.main:app --host 127.0.0.1 --port "${E2E_API_PORT:-8000}"
    ;;
  *)
    echo "usage: scripts/verification/e2e-api.sh prepare|serve|reset-wis2|drain-wis2" >&2
    exit 2
    ;;
esac
