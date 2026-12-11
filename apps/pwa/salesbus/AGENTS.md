# Salesbus (`@barrelsgd/pwa-salesbus`)

Port **3030** (local dev only). Static export (`output: "export"`, written
to `out/`), a Barrels product (ADR-0063, ADR-0073: a Cloudflare Pages PWA, not a
Docker container). Built on the shared phone-app kit `packages/pwa-kit`: read
`packages/pwa-kit/AGENTS.md` before changing a shared part. Public address:
`https://salesbus.barrels.gd`, staging `https://salesbus.staging.barrels.gd`
(one Pages project per environment). Nothing in the repository deploys it; the
Pages projects, custom domains and redirect allowlist entries are owner steps,
and their status is kept in `docs/deployment.md`, "Shop Keeper and Salesbus
(Cloudflare Pages)".
Lane spec: `docs/design/salesbus.md` (Plain brand, van-driver ergonomics).
API: `apps/api/fastapi/src/salesbus/AGENTS.md` (the module) and
`apps/api/fastapi/src/commerce/AGENTS.md` ("Salesbus MVP", the rules).

## What exists (MVP, #2670): online, cash only

- **Sign in and business** as Shop Keeper (`src/lib/session.ts`, `VanSession`):
  emailed code through `/auth/apps/salesbus/email-code/*`, access token in memory,
  session token in `sessionStorage`. The business needs the Salesbus app switched
  on and the person the `salesbus-member` role.
  Two-step accounts (#3608): the code screen also has an optional authenticator-code field (an authenticator or recovery code); a 400 whose detail says "Two-factor" shows `authenticator-needed` (not `wrong-code`), focuses that field, and the retry sends `totp_code` with the same emailed code, as Janitor does.
- **Today** (`today-screen.tsx`): the run's stops in order with Waiting, Done or
  Skipped; or the routes with "Start today's run" (the API returns the same run
  if it already exists).
- **Stop** (`stop-screen.tsx`, `src/lib/visit.ts`): quantity stepper and price per
  product, cash, note, Save or Skip with a reason. The visit id is made once per
  opening and reused for a retry of the same entry, so a double tap or a re-send
  records one visit; a changed entry gets a new id and a landed first send then
  answers 409.
- **End of day** (`day-screen.tsx`): the server's run summary, never added up in
  the app.
- **Routes** (`office-screen.tsx`): create a route (Idempotency-Key per attempt);
  two columns at laptop width.
- Offline: a banner and every failed call keeps the entries on screen with a
  retry. Selling offline is not built.

## Rules

- **Storage: only `sessionStorage`.** Nothing in `localStorage`, IndexedDB, a
  service-worker cache or a URL (`src/components/van-app.test.tsx` proves it).
- Everything stays static: no server actions, no route handlers, no API logic
  in the app. Backend logic goes in FastAPI (`src/salesbus/`, shared catalogue reads in `src/commerce/`).
- Money is whole minor units from the keystroke on (`src/lib/money.ts`).
- `src/env.ts` is the only place that reads `process.env`. `NEXT_PUBLIC_API_URL`
  is the API origin; unset means "not connected".
- Calls use `@barrelsgd/api-client` only; a response must pass the generated Zod
  schema or it is a failure, never data.
- Colours: `--color-pwa-*` in `src/styles/app.css` only. Never `--gm-*`.
- `public/_headers` allows the production API origin in `connect-src` and nothing
  else. The build ends with `pwa-kit-pages-headers` (pwa-kit), which rewrites that
  one origin in `out/_headers` from `NEXT_PUBLIC_API_URL`, so a staging build calls
  the staging API. On Pages it refuses a build with no API, or with the wrong one
  for its branch. Never write a staging origin into `public/_headers`.
- Hosting files: `/_next/static/*` is cached for good, the manifest is `no-cache`,
  and there is no service worker. The app has one address: any other is the
  export's `404.html` (`src/app/not-found.tsx`), which goes to `/`. Do not add
  `public/_redirects`. `src/pages-files.test.ts` checks all of this.
- Stop screens use 56 px controls; nothing is smaller than 44 px; inputs 16 px+.
- Tests: `pnpm --filter @barrelsgd/pwa-salesbus test`; type check
  `pnpm --filter @barrelsgd/pwa-salesbus type-check`. Dev: `pnpm dev:pwa:salesbus`
  (host only).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
