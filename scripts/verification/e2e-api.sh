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
# The journey resets the register and drains into the drop, so both are fixed to
# the throwaway ones: an inherited value that differs is refused, never used.
register_default="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@${POSTGRES_SERVER}:${POSTGRES_PORT}/barrels_e2e_eregister"
drop_default="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/barrels-e2e-wis2-incoming"
if [[ "${PROJECT_NAME}" != *"(browser journeys)"* ]]; then
  echo "e2e-api.sh: refusing PROJECT_NAME='$PROJECT_NAME'; it must name the browser journeys." >&2
  exit 2
fi
for pair in "EREGISTER_DATABASE_URL:$register_default" "WIS2BOX_INCOMING_DIR:$drop_default"; do
  name="${pair%%:*}"
  want="${pair#*:}"
  if [[ -n "${!name:-}" && "${!name}" != "$want" ]]; then
    echo "e2e-api.sh: refusing inherited $name; the journeys use their own throwaway value." >&2
    exit 2
  fi
done
# `pnpm start` creates databases named app and eregister on :5432 for a developer;
# the journeys touch only their own names. `app` is allowed in CI, where the
# workflow's Postgres service is the throwaway one.
if [[ "${POSTGRES_DB}" != grenmet_e2e && ! ( "${CI:-}" != "" && "${POSTGRES_DB}" == app ) ]]; then
  echo "e2e-api.sh: refusing POSTGRES_DB='$POSTGRES_DB'; use a database named grenmet_e2e (docs/web/development.md)." >&2
  exit 2
fi
EREGISTER_DATABASE_URL="$register_default"
WIS2BOX_INCOMING_DIR="$drop_default"
EREGISTER_DB_NAME=barrels_e2e_eregister
export EREGISTER_DATABASE_URL WIS2BOX_INCOMING_DIR EREGISTER_DB_NAME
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
