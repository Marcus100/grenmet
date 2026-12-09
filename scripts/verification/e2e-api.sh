#!/usr/bin/env bash
# The API that the browser journeys talk to (.github/workflows/e2e.yml, and
# locally: docs/web/development.md, "Browser journeys").
#
#   scripts/verification/e2e-api.sh prepare   # migrate, then seed what the journeys need
#   scripts/verification/e2e-api.sh serve     # run uvicorn in the foreground on :8000
#
# `prepare` runs the same prestart script the API container runs (migrations,
# the sign-in catalogue, the first superuser) and then the Babydoll bookings
# seed and the two HR accounts (scripts/seed_e2e_hr.py), so the journeys use the
# repository's own seed data and nothing else.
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
# Its own Redis database (15), not the dev stack's 0: a dev worker on database 0
# must not pick up this stack's jobs. CI sets REDIS_URL explicitly (its own runner).
: "${REDIS_URL:=redis://127.0.0.1:6379/15}"
: "${EMAILS_FROM_EMAIL:=test@example.com}"
: "${SMTP_HOST:=127.0.0.1}"
# The mail catcher (Mailpit) the journeys read codes from; it does not use TLS.
: "${SMTP_PORT:=1025}"
: "${SMTP_TLS:=false}"
# The manage link in the seeded profile points at the bookings app under test.
: "${BOOKINGS_APP_URL:=http://localhost:3015}"
export PROJECT_NAME ENVIRONMENT SECRET_KEY FIRST_SUPERUSER FIRST_SUPERUSER_PASSWORD \
  POSTGRES_SERVER POSTGRES_PORT POSTGRES_USER POSTGRES_PASSWORD POSTGRES_DB \
  REDIS_URL EMAILS_FROM_EMAIL SMTP_HOST SMTP_PORT SMTP_TLS BOOKINGS_APP_URL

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

# Email goes only to a catcher on this machine: Resend is never used here (a
# placeholder key some web apps need at build time must not reach the API) and
# no other SMTP host is accepted, so no mail leaves the runner.
unset RESEND_API_KEY
# The settings are not case-sensitive: a lowercase or mixed-case variable would
# load a key too. Refuse without printing the value. No pipeline: under
# pipefail `env | grep -q` can fail open when env gets SIGPIPE.
resend_key_set=0
while IFS= read -r name; do
  if [[ ${name,,} == resend_api_key && -n ${!name-} ]]; then
    resend_key_set=1
  fi
done < <(compgen -e)
if ((resend_key_set)); then
  echo "e2e-api.sh: a RESEND_API_KEY variable (in some letter case) is set in the environment, so the journeys could send real email. Unset it and run again." >&2
  exit 2
fi
case "$SMTP_HOST" in
  127.0.0.1 | localhost | ::1) ;;
  *)
    echo "e2e-api.sh: refusing SMTP_HOST='$SMTP_HOST'; only a local mail catcher (127.0.0.1, localhost) is allowed." >&2
    exit 2
    ;;
esac

cd "$(dirname "$0")/../../apps/api/fastapi"

# The API also reads RESEND_API_KEY from .env.local (src/email_config.py), and an
# empty value is ignored there, so unsetting it above is not enough: with a key
# in that file the journeys would send real email through Resend (any letter case). Refuse instead.
# Only the key name is searched; the value is never printed.
if [[ -f .env.local ]] && grep -Eiq "^[[:space:]]*(export[[:space:]]+)?RESEND_API_KEY[[:space:]]*=[[:space:]]*[\"']?[^[:space:]\"'#]" .env.local; then
  echo "e2e-api.sh: apps/api/fastapi/.env.local sets RESEND_API_KEY, so the journeys would send real email. Move that file aside (or remove the line) and run again with a clean env file." >&2
  exit 2
fi
run=(uv run --frozen --package fast-back)

case "${1:-}" in
  prepare)
    "${run[@]}" bash scripts/prestart.sh
    "${run[@]}" python -m src.bookings.seed
    # The employee and approver of the HR request journey (apps/web/gaa-admin/e2e).
    "${run[@]}" python scripts/seed_e2e_hr.py
    ;;
  serve)
    # The API's worker runs beside it: booking emails go through the outbox and
    # only the worker sends them (to the mail catcher). E2E_WORKER=0, false or no
    # leaves it out. Each process runs in its own group (setsid) so the trap can
    # stop uvicorn and the worker with everything `uv run` started under them.
    pids=()
    stop_all() {
      trap - EXIT INT TERM
      local pid
      for pid in "${pids[@]}"; do
        kill -- "-$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
      done
    }
    trap stop_all EXIT
    trap 'stop_all; exit 143' INT TERM
    case "${E2E_WORKER:-1}" in
      0 | false | no | FALSE | NO) ;;
      *)
        setsid "${run[@]}" arq src.worker.main.WorkerSettings &
        pids+=("$!")
        ;;
    esac
    setsid "${run[@]}" uvicorn src.main:app --host 127.0.0.1 --port "${E2E_API_PORT:-8000}" &
    pids+=("$!")
    # Returns when uvicorn exits (the last started); the trap then stops the rest.
    wait "${pids[-1]}"
    ;;
  *)
    echo "usage: scripts/verification/e2e-api.sh prepare|serve" >&2
    exit 2
    ;;
esac
