# Shop Keeper (`@barrelsgd/pwa-shopkeeper`)

Port **3043** (local dev only). Static export (`output: "export"`, written
to `out/`), a Barrels product (ADR-0063). Built on the shared phone-app kit
`packages/pwa-kit`: read `packages/pwa-kit/AGENTS.md` before changing a
shared part. Planned public address: `https://shopkeeper.barrels.gd` (not yet
deployed: the Pages project, DNS record and redirect allowlist entry are owner
steps). Lane spec: `docs/design/shopkeeper.md` (Plain brand). Decision record:
`docs/adr/0063-shopkeeper-salesbus-commerce-core.md`.

## What exists (slice 9, #2522)

- **Sign in** (`src/components/sign-in-screen.tsx`, `src/lib/shop-api.ts`): an
  emailed code through `/auth/apps/shopkeeper/email-code/start` and `/verify`.
  The app is browser-only with no client secret and no authenticator step.
- **Session** (`src/lib/session.ts`, `ShopSession`): the same rules as the Printix
  organiser (`apps/pwa/printix/src/organiser/session.ts`, ADR-0061). The access
  token is in memory and renewed before it ends; the session token is in
  `sessionStorage` under `shopkeeper.session`; a refresh replaces it; a refresh
  the server refuses returns to sign-in. Sign-out revokes on the server, then clears
  the tab even if that call fails.
- **Businesses** (`src/components/business-picker.tsx`): `GET /api/v1/commerce/me/organisations`
  (the person's own memberships, with role). The chosen business id is kept in
  `sessionStorage` under `shopkeeper.business` and reopens on a reload.
- **Products** (`src/components/product-list.tsx`): the slice 0 read,
  `GET /api/v1/commerce/org/products` with `X-Barrels-Organisation`. Read only.
- **Root** (`src/components/shop-app.tsx`): one screen at a time. The server
  render is a placeholder; the session is read only after mount.
- Errors (`src/lib/problems.ts`) map to plain sentences. An unexpected error is
  reported with `reportError` (`src/lib/report-error.ts`, re-exported from
  pwa-kit) and shown as a fallback. Nothing secret reaches a report.

## Rules

- **Storage: only `sessionStorage`.** Nothing in `localStorage`, IndexedDB, a
  service-worker cache or a URL. `src/components/shop-app.test.tsx` proves a full
  sign-in writes nothing to `localStorage` or IndexedDB. Selling, stock and device
  data (later slices) need their own decision before they are stored on the phone.
- Everything stays static: no server actions, no route handlers, no API
  logic in the app. Backend logic goes in FastAPI (`src/commerce/`).
- `src/env.ts` is the only place that reads `process.env`. `NEXT_PUBLIC_API_URL`
  is the API origin (https, or http on this machine only). Unset means "not
  connected": the app calls nothing.
- Calls use `@barrelsgd/api-client` only. Responses must pass the generated Zod
  schema, or the answer is a failure, never data.
- Colours: `--color-pwa-*` names in `src/styles/app.css` only. Never `--gm-*`.
- `public/_headers` lists the production API origin in `connect-src`. A staging
  build needs that origin rewritten (as the Printix build does, `csp-headers.ts`)
  before it is deployed; not built yet.
- Controls at least 44 px tall; inputs at 16 px or more.
- Tests: `pnpm --filter @barrelsgd/pwa-shopkeeper test`. Type check:
  `pnpm --filter @barrelsgd/pwa-shopkeeper type-check`. Dev: `pnpm dev:pwa:shopkeeper`
  (host only).
