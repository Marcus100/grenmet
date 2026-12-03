# AGENTS.md

Canonical instructions for every coding agent in this monorepo (Codex, Claude
Code, and others). Do not create `CLAUDE.md` files; Claude Code reads
`AGENTS.md` natively when none exists.

**Project:** Barrels Grenada is the software company. Grenada Airports
Authority (GAA) is a client organisation; Grenada Meteorological Service (GMS)
is its meteorological department. Neither is a Barrels product. This
pnpm/Turborepo monorepo holds Next.js 16 / React 19 web apps, a FastAPI
(Python 3.14) modular-monolith API, shared packages, and GMS operational
tooling. Start with `docs/technical-overview.md`.

## Instruction map — read the nested file before editing its directory

| Path | Covers |
| --- | --- |
| `apps/api/fastapi/AGENTS.md` | FastAPI conventions, testing, OpenAPI contract |
| `apps/api/fastapi/src/<domain>/AGENTS.md` | Domain owners, invariants, tests (auth, hr, cap, wxproducts, wxwatch, audit, notifications, subscriptions, contact, feedback, organisations, flights, models_guidance, storage, billing, worker, eregister, janitorial, transport, events, stores, baseline, environmental, almanac, push, rewards, bookings, webhooks_out, contacts, payments, feature_flags, content_distribution, printix, commerce) |
| `apps/web/<app>/AGENTS.md` | account, admin, auth, bookings, cap, cms, docs, elections, events, gaa-admin, gms, gmsdash, hr, mbia, signal |
| `apps/web/barrels/AGENTS.md` | Static Barrels Grenada company homepage |
| `apps/web/babydoll/AGENTS.md` | Babydoll Beauty Bar client website (Next.js, Cloudflare Pages) |
| `apps/web/commit/AGENTS.md` | Commit, the Barrels engineering blog (one post per release; static, Cloudflare Pages) |
| `apps/pwa/<app>/AGENTS.md` | Phone apps on `packages/pwa-kit` (`pnpm new:pwa`; script `dev:pwa:<app>`): printix (the Printix ticket scanner, a Barrels collaboration, 3064) |
| `packages/bookings-web/AGENTS.md` | Public booking flow (slot picker, booking form, manage-booking, Turnstile) used by the bookings app; host owns server calls |
| `packages/<pkg>/AGENTS.md` | api-client, auth, bookings-web, email-templates, gms, pwa-kit, theme, ui |
| `docs/playbooks/full-stack-feature.md` | End-to-end: model → migration → route → OpenAPI → client → UI → tests |

## Commands

```bash
pnpm install  # dependencies
pnpm start  # Docker services (Postgres, Redis, FastAPI, worker) — HOST ONLY
pnpm dev:web:<app>  # auth:3000 gaa-admin:3001 docs:3002 gms:3003 signal:3004 mbia:3005 cms:3006 elections:3007 events:3009 cap:3010 admin:3012 gmsdash:3013 babydoll:3014 bookings:3015 account:3018 commit:3019 (hr: see its AGENTS.md) — HOST ONLY
pnpm verify:changed  # only the gates this diff needs (--dry-run to list; --full adds fuzz; PYTEST_WORKERS=n)
pnpm fix:changed  # formats dirty files; in shared checkouts use `pnpm exec ultracite fix <owned-files>`
pnpm type-check  # TypeScript across all packages
pnpm e2e  # Playwright smoke tests (needs the app's dev server)
turbo run test --filter=@barrelsgd/<package>  # one package's tests
pnpm generate:api-client && pnpm check:drift  # regenerate the client; drift fails CI
pnpm guardrails:staged  # FastAPI contract pairing check on staged files
```

FastAPI (from `apps/api/fastapi`; host stack uses `docker compose exec api …`):

```bash
uv run --frozen --package fast-back pytest [tests/<domain>/]  # tests
uv run --frozen --package fast-back alembic [-c src/<domain>/alembic.ini] upgrade head  # migrations
./scripts/lint.sh  # Ruff + format check + mypy
PROJECT_NAME='Barrels Grenada' uv run --frozen --package fast-back python -c "from src.main import app; import json; json.dump(app.openapi(), open('openapi.json', 'w'), indent=2)"  # regen openapi.json
```

Inside the agent dev container there is no docker CLI and Compose hostnames don't
resolve: prefix tests with `POSTGRES_SERVER=host.docker.internal
REDIS_URL=redis://host.docker.internal:6379/0` (full list in
`apps/api/fastapi/AGENTS.md` → Testing).

## Always

- Check cheaply locally and let GitHub run the heavy gates: while building, format and lint the files you touch and run the tests of the code you changed (one suite at a time on small machines). The pre-push hook only lints the files you push; GitHub CI runs the full lint, type check, tests and image builds on every pull request and is the gate that counts. `PRE_PUSH_FULL=1` runs the full local check suite when you want it.
- Before calling a task done, run the targeted tests of what you changed, grep every importer and callsite of changed symbols, finish every affected layer, then push: GitHub CI is the full gate and a task is done when it is green. Run `pnpm verify:changed` locally only for work you are not pushing (or with `--full` before a risky merge); a Stop hook asks once if changes are neither pushed nor verified. See the blast-radius table in `docs/agents/workflow.md`.
- Put backend logic in Python (FastAPI). The only TypeScript backend is the Payload CMS (`apps/web/cms`). Next.js route handlers may only validate, proxy to FastAPI, or render; never add database access, business rules, or delivery there.
- Failure budget: if the same check fails twice on the same error, stop editing. Report the raw output and your proposed fix, then wait for the user (routines: record it in the run record, mark the outcome `blocked` and stop).
- Before building, state the task contract: deliverable, constraints, non-goals and acceptance check. Skip it only for one-line fixes.
- Every new feature or significant logic change ships with tests in the same task; if there is no clear test target, say what you verified and its limits.
- Follow existing patterns. Before introducing a new pattern, library or abstraction, state the problem, why the existing approach falls short, and the tradeoffs.
- GAA is the client, GMS its meteorological department. Barrels Grenada owns the software; GAA and GMS own their data and Barrels processes it (ADR-0033, amended 21 Nov 2026); GAA keeps its marks and `Owner: GAA/GMS` docs. The repo is public: private and personal data go in `/private/`.
- Before acting on a setup or diagnosis theory, confirm the environment with a cheap check (host vs devcontainer, which Docker daemon, which port or config file). Run `pnpm start` and `pnpm dev:web:*` on the host only.
- Lead with the answer or next step in plain language; keep responses short, and teach one concept at a time with a hands-on command. Apply user corrections immediately and record lasting rules in the relevant doc or `AGENTS.md`.

## Ask first

- Work outside the task or domain the user has authorized. The requested outcome is the scope: related source, tests, contracts, generated artifacts, docs and additive migrations are included; respect explicit file limits. Existing session authorization counts.
- Adding an npm package not in the `pnpm-workspace.yaml` catalog, or any Python dependency.
- Modifying `turbo.json`, `biome.jsonc`, or any `tsconfig*.json`.
- Destructive schema or data changes, breaking API changes, or widening public access or permissions.
- Cross-project architecture changes or business-policy decisions the repository and session do not resolve.

## Never

- Merge to `staging` or `main`, publish releases, deploy to production, change secrets, spend money or delete anything without the owner's explicit authorization.
- Push to `dev`, `staging` or `main`, push tags, delete remote branches, force-push, bypass hooks, or run destructive git commands (blocked by `.claude/hooks/block-dangerous-git.mjs`).
- Write `.env*` files or hand-edit `packages/api-client/src/gen/` (blocked by `.claude/hooks/protect-files.mjs`).
- Implement a review-only or planning-only request before the user authorizes implementation.
- Use Prettier or ESLint; Biome/Ultracite through `pnpm fix` is the only formatter and linter.

## Git, parallel agents and handoff

- **Factory flow:** agents automate everything through the merge into `dev`; the owner's first approval is `dev → staging`. Work in a worktree per task, push the task branch, open a PR into `dev` and merge it yourself once CI is green on its head and a fresh-context review has no open blocking finding, alone in its command: `gh pr merge <num> --repo Marcus100/grenmet --merge --match-head-commit <full head sha>` (cloud: REST, see `docs/agents/workflow.md`). `risk:high` also needs a clean `security-reviewer` pass named in the body. Skills, role briefs, `docs/agents`, guardrail tests and this file also merge once the body has `Security review: no open findings (<reviewer>, <sha>)`, then a phone alert to the owner, also for a PR left unmerged, naming the blocker. Enforcement files (hooks, settings, `.codex`, Codex rules, `.github`, rulesets, `.husky`, `package.json`, guardrail scripts) are owner-merge; agents never edit hooks, settings or Codex rules. The hook enforces this. The Scrum Master opens the `dev → staging` PR, with a recap, at each daily cut or when the owner asks (`docs/scrum.md`); the owner merges `staging` and `main` (agents never arm auto-merge; `promote-staging.yml` stays off unless the owner enables it). Routines (not yet connected): `docs/agents/routines.md`. Roles: `docs/agents/roles.md`; full rules: `docs/agents/workflow.md`.
- Never hand-merge `openapi.json` or `packages/api-client/src/gen/`; regenerate both.
- No `Co-Authored-By` trailer on commits (owner rule).
- Read `SESSION_LOG.md` (main checkout root) before assuming a task is untouched; append one entry after meaningful work. Read-only reviewers write nothing, including session logs; this exception overrides the logging requirement here and in `docs/agents/workflow.md`. The author records the review outcome. Run the `file-friction` skill if you worked around anything. Tool switches, browsers, MCP servers and plugins: `docs/agents/tool-usage.md`.
- Use the `api-change` skill for FastAPI contract changes and `gaa-admin-change` before touching `apps/web/gaa-admin`. Check `.claude/skills/` (also `.agents/skills`) before improvising CI triage, pre-merge, release or diagnosis. Write and change skills to `docs/agents/skill-standard.md`; `pnpm test:guardrails` lints them.
- Issues: GitHub Issues for `Marcus100/grenmet` via `gh`. A "Fixes #N" in a commit closes the issue when it reaches `dev` (`close-issues-on-dev` workflow; GitHub alone only closes on `main`). Triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix` (`docs/agents/triage-labels.md`). Domain language: root `CONTEXT.md` (created lazily by `/domain-modeling`) plus `docs/adr/` (`docs/agents/domain.md`).
- Sub-agents: for role-spanning work or a fresh-context review, use the `team-roles` skill (role briefs in `.claude/agents/`, works in Claude Code and Codex; `docs/agents/roles.md`). For exploration or anything else, delegate only when the user asks. Pass the relevant nested `AGENTS.md` paths.

## Code conventions

Frontend (full style rules in `.agents/rules/ultracite.mdc`):
- No `any` (use `unknown` and narrow); no `forwardRef` (React 19 `ref` prop).
- No `process.env` in app code: use the app's typed env module (`src/env.ts` or `src/lib/env.ts`; except `next.config.*`, `instrumentation.ts`, `sentry.*.config.ts`).
- Server Components by default; React Query only for client-side mutations and polling.
- `catalog:` for shared deps; `@/` path alias; UI primitives from `@barrelsgd/ui/components/ui/<name>`, `cn` from `@barrelsgd/ui/lib/utils`.
- Types, fetch clients, hooks and Zod schemas come from `@barrelsgd/api-client`; never hand-write a FastAPI response type.
- Let unexpected errors throw to `error.tsx`/`global-error.tsx`. If you catch and show a fallback, call `reportError(error, "<area>")` from the app's `src/lib/report-error.ts`. Never import `@sentry/nextjs` in a shared package; never put personal data in Sentry; internal user and organisation IDs are allowed (ADR-0037).

Backend (details in `apps/api/fastapi/AGENTS.md`):
- SQLAlchemy models in `models.py`, `src.models.BaseModel` schemas in `schemas.py`; never expose ORM models.
- Thin routers, logic in `service.py`, typed `AppException` subclasses; filter, join and paginate in SQL.
- Frontend-agnostic routes per ADR-0025: zones `public`/`me`/`org`/`admin`, kebab-case nouns, unique schema names, shared helpers (`src/utils/timezones.py`); `tests/test_api_conventions.py` enforces it.
- `require_permission(current_user=…, permission_key=…)` with every key in `src/auth/permissions.py`.
- No sync network calls in `async def`; background work goes to the ARQ worker.
- geonetcast runs devcontainer-first; never `uv sync --package geonetcast` on the host.

Design: read the lane spec `docs/design/<lane>.md` before building UI; each app styles with its own lane's tokens, Tailwind aliases or shadcn semantics (`--gm-*` for the GMS/GAA lanes); name new tokens in the PR. Figma is not linked; never ask for a Figma URL. Details, CI/CD and telemetry rules: `docs/agents/extended-rules.md`.

## Where to Look

| I need to understand… | Read… |
| --- | --- |
| Portfolio, client programmes, repository ownership | `docs/portfolio/` |
| Monorepo structure, auth flow, codebase architecture | `docs/technical-overview.md` |
| Barrels product, AI/data platform, IP strategy | `docs/strategy/` |
| GMS service strategy (not codebase architecture) | `docs/architecture.md` |
| Architecture decisions | `docs/adr/README.md` |
| Building a feature end to end | `docs/playbooks/full-stack-feature.md` |
| Frontend development and testing | `docs/web/development.md` |
| FastAPI dev workflow and testing | `docs/api/development.md` |
| API contracts and public endpoints | `docs/api/contracts.md` |
| Auth package API | `packages/auth/README.md` |
| Environment variables | `docs/env.md` |
| Port allocation | `docs/ports.md` |
| Deployment | `docs/deployment.md` |
| Release promotion | `docs/operations/release-runbook.md` |
| Infrastructure, backups, incidents | `docs/infrastructure.md` |
| Security baseline | `docs/security.md` |
| Troubleshooting | `docs/troubleshooting.md` |
| Design system and workflow | `docs/design-system.md` |
| Data architecture and governance | `docs/data-architecture.md` |
| GMS programme / SOPs | `docs/internal/` |
| HR forms and new form modules | `docs/hr/adding-a-form-module.md` |
| HR forms, roster, attendance and timesheet alignment | `docs/hr/end-to-end-alignment.md` |
| Agent workflow, git, blast radius, hooks | `docs/agents/workflow.md` |
| Agent helpers, principles, routines, run records, benchmarks | `docs/agents/README.md` |
| Agent factory: flow metrics, session scoring, self-improvement loop | `docs/agents/factory.md` |
| Writing or changing a skill (spec limits, testing, Codex parity) | `docs/agents/skill-standard.md` |
| Agent configuration (how this layout works) | `docs/agent-configuration-guide.md` |
| Vendored ops apps (SURFACE, wis2box) | `VENDORED.md` |
