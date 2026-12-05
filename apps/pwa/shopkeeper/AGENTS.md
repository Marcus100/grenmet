# Shop Keeper (`@barrelsgd/pwa-shopkeeper`)

Port **3043** (local dev only). Static export (`output: "export"`, written
to `out/`), a Barrels product (ADR-0063). Built on the shared phone-app kit
`packages/pwa-kit`: read `packages/pwa-kit/AGENTS.md` before changing a
shared part. Planned public address: `https://shopkeeper.barrels.gd` (not yet
deployed: the Pages project, DNS record and redirect allowlist entry are owner
steps). Lane spec: `docs/design/shopkeeper.md` (Plain brand). Decision record:
`docs/adr/0063-shopkeeper-salesbus-commerce-core.md`.

## What exists (slice 9, #2522; till screens #2668)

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
- **Till** (`src/components/till.tsx`): the signed-in business's Sell and Today tabs. The
  basket (`src/lib/cart.ts`, pure) and the sale in flight live in `Till`, so switching tab
  loses neither. Calls are in `src/lib/sales-api.ts` (generated client, schema-checked).
  - **Sell** (`sell-screen.tsx`): favourites grid (`GET /commerce/org/favourites`), search
    over the business's products (loaded client side, up to 1,000), a custom amount, quantity
    steppers, then a cash step (quick amounts, change, short-by). A product's units are read once on first tap
    (`GET /products/{id}/units`): one unit adds straight to the basket, several open a unit picker
    (smallest first, preselected; price = catalogue price x `units_per_unit`), and different units
    of one product stay separate lines. A product with no price or no unit cannot be added (use a
    custom amount). Search shows notices when results are cut (20 shown, 1,000 loaded); a sale
    holds at most 100 lines. The VAT rate comes from `GET /commerce/org/settings` and is
    sent per line exactly as the server derives it (`vatRateBp`).
  - **No double sale:** after a lost answer or a 5xx the cash, quick amounts and basket lock (the sale
    may exist) until it completes or the cashier cancels it ("check Today first"). a sale has a client id (also sent as `Idempotency-Key`). One tap at a
    time (a ref guard); after a lost answer the same id is re-sent while the basket and cash are
    unchanged, so a second tap returns the stored receipt. The attempt is kept in `Till` (not on
    the phone's storage), so a reload forgets it: after one, check Today before charging again.
  - **Receipt** (`receipt-view.tsx`): shows the server's receipt as sent; "Share receipt" uses
    the system share sheet only where `navigator.share` exists.
  - **Today** (`today-screen.tsx`): net takings and counts from `GET /commerce/org/sales`
    (Grenada day, voids subtract), the list, a receipt per row, and a void behind a
    confirmation (own client id, kept until it works).
  - Online only; no offline sales, camera barcode, printer or trust yet.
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
