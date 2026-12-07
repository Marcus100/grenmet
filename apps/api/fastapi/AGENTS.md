# FastAPI AGENTS.md

Guidance for coding agents working in `apps/api/fastapi/`. Each domain under
`src/<domain>/` may have its own `AGENTS.md` with ownership, invariants, and tests —
read it before editing that domain. End-to-end recipe:
`docs/playbooks/full-stack-feature.md`.

To add a new HR form module, follow `docs/hr/adding-a-form-module.md` (recipe) and
`docs/hr/forms-inventory.md` (form→model field mapping).

## Commands (from `apps/api/fastapi`; host stack uses `docker compose exec api …`)

```bash
uv run --frozen --package fast-back pytest [tests/<domain>/]  # tests
uv run --frozen --package fast-back alembic [-c src/<domain>/alembic.ini] upgrade head  # migrations
./scripts/lint.sh  # Ruff + format check + mypy
```

`openapi.json` regeneration: the `api-change` skill. Inside the agent dev container
there is no docker CLI and Compose hostnames do not resolve; see Testing below for
the `POSTGRES_SERVER=host.docker.internal` environment.

Hard rules (also in `docs/agents/code-conventions.md`): every `org`/`admin` route uses `require_permission(current_user=…, permission_key=…)` with a key declared in its module's manifest (`src/<module>/register.py`, collected in `src/auth/permissions.py`), in the ADR-0025 zones (`public`/`me`/`org`/`admin`); no sync network calls in `async def` (background work goes to the ARQ worker); never `uv sync --package geonetcast` on the host (devcontainer-first).

## Project Layout

```text
src/
├── {domain}/
│   ├── router.py       — APIRouter: endpoints only, no business logic
│   ├── schemas.py      — Pure Pydantic API shapes (Create, Public, ListPublic)
│   ├── models.py       — SQLAlchemy 2.0 ORM models (`src.orm.Base`) + domain enums
│   ├── service.py      — Business logic (async functions)
│   ├── dependencies.py — Annotated type aliases for Depends
│   ├── exceptions.py   — Domain-specific AppException subclasses
│   └── constants.py    — Error codes, string constants
├── config.py           — Global Settings (BaseSettings)
├── models.py           — Shared Pydantic base (BaseModel = CustomModel)
├── exceptions.py       — Global exception hierarchy + handlers
├── dependencies.py     — SessionDep, CurrentUser, TokenDep type aliases
├── database.py         — async_engine, async_session_factory
├── domain_manifest.py  — Domain and Mount types for <domain>/register.py (ADR-0031)
├── domains.py          — registered domains and MOUNT_ORDER, the one ordered router list
├── integration_events.py — typed events between modules: publish, consume once (#2886)
└── main.py             — FastAPI app, lifespan, middleware; mounts routers in MOUNT_ORDER
```

**Module boundaries (ADR-0077):** every package under `src/` is kernel, platform or product in `src/module_layers.py`. The kernel imports no module; platform modules never import a product; product modules never import another product. Cooperate through a platform hook registered in `register.py`, an integration event, the outbox, or stored IDs, never another module's tables. A new package is classified in the same change. `tests/test_module_boundaries.py` fails on any new wrong-way import; its allowlist (`tests/snapshots/module_boundaries_allowlist.json`) may only shrink.

**Integration events (#2886, ADR-0078, ADR-0079 decision 6):** when one module must react to what another did (a weather warning reaching airport operations), the publisher declares the event and the consumer declares its handler; neither imports the other.

- **Declare** in the publisher's manifest: `events=(EventDef("wxwatch.warning_issued", "src.wxwatch.events:WarningIssued"),)`. The name is `<domain>.<what_happened>` (more dotted parts allowed, `met.aerodrome_warning.issued`); the schema is a `src.models.BaseModel`. Add a new event (or raise `version`) rather than change a published payload.
- **Publish** in the transaction that made the change: `await integration_events.publish(session, publisher="wxwatch", event=..., data=WarningIssued(...), key=f"{warning.id}:{warning.revision}")`. An event the publisher's manifest does not declare raises `UndeclaredEvent`; a payload that does not fit the schema raises `ValidationError`. One outbox row per consumer is written; the same `key` gives the same event id, so a repeat adds nothing. The key names one occurrence: include the revision when a record can change and publish again (a second publish under the same key is dropped). A schema may only gain optional fields; anything else is a new event or version.
- **Consume** in the consumer's manifest: `consumes=(EventConsumer("wxwatch.warning_issued", "src.operations.events:on_warning"),)`, an `async def on_warning(session, event: IntegrationEvent)`. The worker records a receipt `(consumer, event id)` in `platform.integration_event_receipt` and runs the handler in one transaction, so an event that arrives twice changes nothing the second time. A handler that also sends mail or calls a provider must tolerate a repeat itself.
- `EventCatalogue.from_domains` checks the manifests (a test runs it on `DOMAINS`): names start with their domain, nothing is declared twice, every consumed event is declared, no module consumes its own event. The worker resolves every schema and handler path at startup. Tests: `tests/test_integration_events.py`.

Imports use the module name, not individual symbols, for both cross-domain and intra-domain service imports. This avoids name collisions between route functions and service functions:
```python
# Do — module import, no collision, origin is clear at the call site
from . import service                          # intra-domain
from src.auth import service as auth_service   # cross-domain

# Don't — importing by name creates collisions (route can't also be named create_user)
from .service import create_user
from src.auth.service import create_user
```

## Two-Layer Model Pattern

**Never collapse DB models and API schemas into one class.**

| Layer | Base class | Location | Purpose |
|---|---|---|---|
| DB model | SQLAlchemy ORM declarative model | `{domain}/models.py` | Table definition |
| API schema | `src.models.BaseModel` | `{domain}/schemas.py` | Request/response shape |

```python
# models.py — DB layer
class LeaveRequest(Base):  # from src.orm import Base
    __tablename__ = "leave_request"
    __table_args__ = {"schema": "hr"}
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("user.id"), index=True)
    ...

# schemas.py — API layer (always extend src.models.BaseModel, not Pydantic directly)
# Exception: internal-only Pydantic models (e.g. settings wrappers in config.py) may use pydantic.BaseModel
from src.models import BaseModel

class LeaveRequestCreate(BaseModel):
    leave_type: LeaveType
    start_date: date
    ...

class LeaveRequestPublic(BaseModel):
    id: uuid.UUID
    status: RequestStatus
    ...
```

Services return DB models. Routes always declare `response_model` with a `Public` schema so FastAPI filters and validates the output — internal DB fields never leak:
```python
# service.py — returns the DB model
async def create_leave_request(...) -> LeaveRequest:
    ...
    return leave_request  # SQLAlchemy ORM instance

# router.py — response_model converts it to the API shape
@router.post("/leave-requests", response_model=LeaveRequestPublic, status_code=status.HTTP_201_CREATED)
async def create_leave_request_endpoint(...) -> Any:
    return await service.create_leave_request(...)
```

## SQL first, Pydantic second

Use SQLAlchemy statements to perform filtering, joins, aggregation, pagination,
and database-side JSON shaping. Fetch only the columns needed by the use case;
do not load a graph of ORM objects and then rebuild the same result in Python.
Use Pydantic after the database has produced the result, at the HTTP input and
output seam. This keeps query semantics in PostgreSQL and leaves Pydantic to
validate and serialize API contracts.

## Dependencies

Define `Annotated` type aliases in `dependencies.py`. Never inline `Depends` in route signatures.

```python
# dependencies.py
SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]

# router.py — clean, alias-only params
async def my_endpoint(*, session: SessionDep, current_user: CurrentUser, payload: MyCreate) -> Any:
    ...
```

Chain dependencies for permission checks:
```python
async def valid_owned_request(
    request: Annotated[LeaveRequest, Depends(valid_leave_request_id)],
    current_user: CurrentUser,
) -> LeaveRequest:
    if request.user_id != current_user.id:
        raise AuthorizationError()
    return request
```

## Exception Handling

Use `AppException` subclasses in service/dependency layers. Reserve raw `HTTPException` for protocol-level errors (auth, token parsing) in `dependencies.py`.

```python
# services and dependencies — raise typed exceptions
raise NotFoundError("Leave request not found")
raise AuthorizationError("Not allowed to action this request")

# only in low-level auth deps — HTTPException is acceptable
raise HTTPException(status_code=401, detail="Invalid token", headers={"WWW-Authenticate": "Bearer"})
```

Never catch bare `Exception` around route bodies. Catch the specific class; let global handlers handle the rest.

## Route Conventions

```python
@router.post(
    "/hr/leave-requests",
    response_model=LeaveRequestPublic,
    status_code=status.HTTP_201_CREATED,
    summary="Create leave request",
    description="Creates a leave request for the current user.",
    tags=["hr-leave"],
    responses={
        status.HTTP_403_FORBIDDEN: {"description": "Insufficient permission"},
        status.HTTP_404_NOT_FOUND: {"description": "Leave request not found"},
    },
)
async def create_leave_request_endpoint(
    *, session: SessionDep, current_user: CurrentUser, payload: LeaveRequestCreate
) -> Any:
    return await service.create_leave_request(session=session, current_user=current_user, payload=payload)
```

- Use `*` to make all route params keyword-only.
- Always set `response_model`, `status_code`, `summary`, `description`, `tags`, and `responses`.
- Document errors with the constants in `src/openapi_responses.py`, e.g.
  `responses={**AUTHENTICATED, **NOT_FOUND}`. `tests/test_openapi_contract.py`
  fails any authenticated or path-addressed operation without a documented 4xx.

## Async and Blocking I/O

| Route does | Use |
|---|---|
| `await`-able I/O (DB, HTTP) | `async def` |
| Sync-only library (no async client exists) | `def` — FastAPI runs it in threadpool |
| Mix: async route + one sync call | `async def` + `await run_in_threadpool(fn, *args)` |
| CPU-heavy or retryable work | Enqueue for the ARQ worker (`src/worker/`) |
| Call to an external host (Stripe, S3, Resend, Turnstile) | Never inside an open transaction (#2596): read first, `await end_transaction(session)` from `src/db_io.py`, call, then write the result in a short second transaction with an idempotency key. Tests: `assert_no_open_transaction(session)` in the fake client |

```python
# Don't — blocks the event loop
@router.get("/bad")
async def bad():
    result = requests.get("https://example.com")  # sync inside async

# Do — wrap sync call in threadpool
from fastapi.concurrency import run_in_threadpool

@router.get("/ok")
async def ok():
    result = await run_in_threadpool(legacy_client.fetch, "id")
    return result
```

**BackgroundTasks** — use only for fire-and-forget tasks under ~1 second that can be silently dropped (e.g. sending a welcome email). There is no retry. If the worker dies, the task is lost. Use the ARQ worker (`src/worker/`) for anything you'd page on.

## Enums

Use `str, Enum` (not `StrEnum`) — kept for consistency with existing enums; `StrEnum` changes `str()` semantics (`str(member)` yields the value, not `Class.MEMBER`), so don't mix the two:

```python
from enum import Enum

class LeaveType(str, Enum):
    VACATION = "VACATION"
    SICK = "SICK"
```

## Status columns and state machines

Every stored status is listed with a decision in `tests/test_state_machine_inventory.py`: a lifecycle with rules has one transition table (the domain's `transitions.py`) and every later status write goes through its `move_*` guard; a switch, an insert-time outcome or a descriptive attribute says why it has no table, and a lifecycle still checked where it is written is marked `IN_PLACE` as a candidate for the next table. Read that file first to find the rules for any status. A new status column, or a status assigned outside the listed files, fails the test until it is listed. Pattern to copy: `src/stores/transitions.py` with `tests/stores/test_requisition_transitions.py` (table-driven, no database). Keep refactors behaviour-preserving: same status code, message and check order.

## Settings

Add domain-scoped settings to a `BaseSettings` subclass in `{domain}/config.py`, not to the global `Settings`. Follow the `AuthConfig` pattern in `src/auth/config.py`.

```python
from pydantic_settings import BaseSettings, SettingsConfigDict

class MyDomainConfig(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MY_DOMAIN_", env_file=".env.local", extra="ignore")
    SOME_KEY: str = "default"

my_domain_settings = MyDomainConfig()
```

## Observability

**Logging** — `src/logging_config.py` configures structured JSON output via `python-json-logger`. Call `configure_logging()` once at startup (already wired in `main.py`). Set `LOG_FORMAT=text` locally for human-readable output, `LOG_LEVEL` to control verbosity.

**No APM agent** — don't add ddtrace or another APM agent: none is provisioned and it slows cold starts. Uptime is Better Stack, errors and cron check-ins are Sentry, counters are `src/operational_metrics.py` (`docs/operations/analytics-monitoring.md`).

**Sentry** — Captures exceptions automatically via `sentry_sdk.init` in `main.py` (API) and `src/worker/main.py` (worker), with the content-minimising policy in `src/telemetry.py`. `logger.error`/`logger.exception` calls are reported too, so never swallow an unexpected exception silently: log it or re-raise. Only `area`, `digest` and `request_id` tags survive scrubbing. Controlled by `SENTRY_DSN`.

**Sentry Logs** — `WARNING` and above also go to Sentry Logs (`enable_logs`, `scrub_sentry_log` in `src/telemetry.py`; off with `SENTRY_LOGS_ENABLED=false`). Only the call's template is sent: pass values as `%s` arguments, never f-strings, because text arguments become `<text>` and numbers stay; emails and long numbers are redacted even from the template. From `extra=`, only internal IDs (`user_id`, `organisation_id`, `actor_id`, `subject_id`, `target_id`, `request_id`), `area` and `error_type` survive. To see a technical value in Sentry, put it in one of those fields (`error_type` for an exception class name). The full line stays on stdout for `docker logs`.

**Domain logging** — Every service file has `logger = logging.getLogger(__name__)`. Log key business events at `INFO` with structured `extra={}` dicts. Log permission denials at `WARNING`.

## JWT

Always use `PyJWT` (`import jwt`). Never use `python-jose`.

```python
import jwt
from jwt.exceptions import InvalidTokenError

payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[ALGORITHM])
```

## Testing

**Prefer async for new tests.** Use `async_client` and `db_async` from `conftest.py`, never a sync `TestClient` or the legacy sync `client` and `db` fixtures.

```python
@pytest.mark.asyncio
async def test_create_leave_request(
    async_client: httpx.AsyncClient,
    superuser_token_headers_async: dict[str, str],
    db_async: AsyncSession,
) -> None:
    resp = await async_client.post(
        "/api/v1/hr/leave-requests",
        headers=superuser_token_headers_async,
        json={...},
    )
    assert resp.status_code == 201
```

- Tests cannot reach the network: an autouse guard (`tests/network_guard.py`) allows only loopback, the database host and Redis, and fails with the host name otherwise. Mock the call; `@pytest.mark.allow_network` is for the rare exception.
- Authenticate with real JWTs (`superuser_token_headers_async`, `normal_user_token_headers_async`); use `app.dependency_overrides` only for external services or forced error paths (see `TESTING.md`).
- Use a real database (the `db_async` fixture hits the actual DB). Don't mock `AsyncSession`.
- `tests/test_api_fuzz.py` (Schemathesis, marked `fuzz`; skipped by default, CI runs
  it in its own job, locally use `pytest -m fuzz`) calls every GET operation with
  generated inputs as the superuser and fails on any 5xx except 503 (a
  separate-database domain without its database). It found the unbounded
  `page` overflow fixed in `src/pagination.py`; bound every numeric query
  parameter (`le=`) so input never reaches PostgreSQL out of range.
- Claude Code cloud session? `scripts/agents/cloud-bootstrap.sh` (a SessionStart hook) has already started Postgres and Redis on `localhost`, synced `fast-back` and `gms-ingest`, and exported `POSTGRES_SERVER`, `REDIS_URL` and `WXPRODUCTS_DATABASE_URL`, so `scripts/agents/api-env.sh uv run --frozen --package fast-back pytest …` works as is. Run it by hand if a session started without it. Sync both packages (`--package fast-back --package gms-ingest`) or the NHC tests fail with `No module named 'gms_ingest'`.
- Format only the files you own (`ruff format <files>`, `pnpm exec ultracite fix <files>`); a bare `ruff format src alembic` rewrites unrelated migrations.
- Anything the default seed creates (`init_db_async`, for example the public sites `barrels` and `signal`) exists only after the `db_async` fixture runs. A test that posts to the API without `db_async` sees an empty database; add `@pytest.mark.usefixtures("db_async")`.
- Running from the agent dev container? There's no docker CLI and Compose service
  names such as `db` and `grenmet-postgres` are not resolvable there. Run
  `uv sync --frozen --package fast-back` once, then override every database/Redis
  host used by the test process:

  ```bash
  POSTGRES_SERVER=host.docker.internal \
  POSTGRES_PORT=5432 \
  POSTGRES_USER=app \
  POSTGRES_PASSWORD=changethis \
  REDIS_URL=redis://host.docker.internal:6379/0 \
  WXPRODUCTS_DATABASE_URL=postgresql://wxproducts:changethis@host.docker.internal:5432/wxproducts \
    uv run --frozen --package fast-back pytest
  ```

- Local API tests can use a disposable, RAM-backed Postgres: `scripts/agents/test-db.sh up`
  (127.0.0.1:5433; `down` removes it). While it runs, `scripts/agents/api-env.sh` and
  `pnpm verify:changed` use it automatically unless `POSTGRES_SERVER` or `POSTGRES_PORT`
  is set (`TEST_DB_AUTO=0` opts out). About 20% faster on the full suite, about twice as
  fast on one file, and it avoids the shared database's connection limit. Details in
  `docs/api/development.md`.
- In a fresh git worktree there is no `.env.local`; run commands through
  `scripts/agents/api-env.sh` from the repo root (it sets the placeholder
  values above unless you already set them), e.g.
  `scripts/agents/api-env.sh uv run --frozen --package fast-back pytest tests/hr -q`.
- Before pushing API changes, run the touched domains' tests
  (`pytest tests/<domain>/`); the pre-push hook does not run pytest. `pnpm verify:changed`
  parallelises automatically (CPUs minus two, two under high load; override with
  `PYTEST_WORKERS`). If higher worker counts against the shared local Postgres cause
  fixture `TimeoutError`s that are not real failures, lower `PYTEST_WORKERS` (CI uses
  one worker per CPU, 4 on GitHub's runners, per shard). `pytest --shard i/n` runs one of CI's file-aligned slices.

  The passwords above are local-development placeholders; use the local stack's
  actual values when they differ, and never commit real credentials. The main
  suite creates a run-owned application database. wxproducts migration and
  authoring fixtures create separate disposable `weather_test_*` databases:
  wxproducts migration `0001` intentionally refuses to install beside the main
  application's untracked tables. Do not point either test database at a
  development or production database. See the root `AGENTS.md` → Commands.

## Best-practice baseline

This service follows [zhanymkanov/fastapi-best-practices](https://github.com/zhanymkanov/fastapi-best-practices).
Where this file is more specific, this file wins. Checklist for new code:

| Practice | In this repo |
|---|---|
| Domain packages under `src/` with `router/schemas/models/service/dependencies/constants/config/exceptions/utils` | Yes; add only the files a domain needs |
| Explicit module imports across domains | `from src.auth import service as auth_service` |
| `async def` for awaitable I/O; sync SDKs via `run_in_threadpool`; heavy/retryable work to a queue | ARQ worker, not Celery |
| Custom Pydantic base for shared serialization | `src.models.BaseModel`, `UtcDateTime` |
| `BaseSettings` split per domain | `src/<domain>/config.py` with an `env_prefix` |
| Dependencies validate against the DB (e.g. `valid_<thing>_id`), are chained, and rely on per-request caching | Prefer `async` dependencies |
| Same path-variable name for the same resource across endpoints so validators are reusable | e.g. `alert_id`, `product_id` |
| Raise `ValueError` in Pydantic validators | FastAPI turns it into a 422 |
| `response_model`, `status_code`, `summary`, `description`, `tags`, `responses` on every route | Enforced by review and `tests/test_openapi_contract.py` |
| API docs hidden in production | `main.py` sets `docs_url`/`openapi_url` to `None` outside allowed environments — keep it that way |
| DB names: `lower_snake`, singular, grouped prefixes, `_at` for datetimes and `_date` for dates | Explicit index/constraint naming via `src.orm.Base.metadata` |
| Migrations static, reversible, date-slug file names | Main `alembic.ini` uses `%%(year)d-%%(month).2d-%%(day).2d_%%(slug)s` |
| Expand, then contract: a drop, rename, type change or NOT NULL on an existing column needs a `CONTRACT` marker (`docs/api/development.md`) | `tests/test_migration_safety.py` checks migrations not in the baseline; `# migration-safety:` waives locking ops only |
| SQL-first; nested JSON via `func.json_build_object` when it saves Python reshaping | See "SQL first, Pydantic second" |
| Async test client from day one; `dependency_overrides` for external services | Real DB + real JWT for auth |
| Models and main migrations agree | `tests/test_alembic_drift.py` runs `alembic check` on the migrated test database; a new model module goes in `src/model_registry.py` (or its domain manifest), which `alembic/env.py` loads |
| Ruff for lint and format | `./scripts/lint.sh`, `./scripts/format.sh` |

**Intentional deviation:** the separate-database domains (`wxproducts`,
`wxwatch`, `eregister`, `janitorial`, `transport`) use hand-written SQL
migrations named `NNNN_<slug>.py` with namespaced revision IDs
(`<domain>_NNNN`), no autogenerate, and explicitly named indexes and
constraints. Their `env.py` refuses to run against the wrong database. Follow
that style there; use the date-slug autogenerate flow only for the main
database.

## Anti-Patterns

| Anti-pattern | Fix |
|---|---|
| `requests.get(...)` inside `async def` | Use `httpx.AsyncClient` or `run_in_threadpool` |
| `time.sleep(...)` inside `async def` | Use `await asyncio.sleep(...)` |
| `from jose import jwt` | `import jwt` (PyJWT) |
| Inline `Depends(fn)` in route signature | Define a named `Annotated` alias in `dependencies.py` |
| Route returning a DB model without `response_model` | Set a `Public` `response_model`, or internal DB fields leak |
| Catching `Exception` around route logic | Catch the specific class; let global handlers run |
| Adding domain config to global `Settings` | Create a domain `BaseSettings` subclass |
| Mocking `AsyncSession` in tests | Use `db_async` fixture (real DB) + `dependency_overrides` for auth |
| Streaming a body or file with a session open | `release_before_streaming` first (`src/streaming.py`) |

## OpenAPI contract conventions

- Keep operation IDs stable, unique, and domain-prefixed (`capGetAlert`,
  `hrCreateLeaveRequest`, `authLogin`).
- Use `src.models.BaseModel` for public Pydantic schemas; do not expose ORM
  models directly.
- Use `UtcDateTime` for API datetimes so serialization retains
  `format: date-time`.
- Promote meaningful finite values to named enums; document intentional open maps
  in the OpenAPI guard exemption registry.
- Declare response models, success statuses, summaries, descriptions, and
  realistic error responses on public routes.
- Regenerate `openapi.json` before Kubb and run `pnpm check:drift`; never edit
  generated client files manually.

## Python runtime

The FastAPI project requires Python 3.14 (`pyproject.toml` is authoritative).
The workspace `.venv` used by `uv run` must be created with that interpreter; do not use a
system Python or a stale environment linked to Python 3.13 or earlier. Python
3.14 syntax such as PEP 758's unparenthesized multiple-exception syntax is
intentional. If a syntax check reports errors around that syntax, verify the
interpreter before changing source code. `scripts/lint.sh` fails early when the
active `uv` environment does not match the configured requirement.
