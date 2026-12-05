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
  - **No double sale:** a sale has a client id (also sent as `Idempotency-Key`), one send at a time
    (a ref guard in `Till`, which owns the send so a tab switch cannot lose its answer; a success
    that lands on Today opens the receipt). The attempt (the exact request body with its id, prices
    and VAT rates, the basket, the cash text, an `ambiguous` flag; `src/lib/sale-attempt.ts`) is marked
    possibly-recorded BEFORE the request leaves and re-sent byte-identical, whatever settings change.
    Only an allow-list of real refusals (400, 401, 403, 404, 422, 429) clears it. Everything else
    stays locked: transport errors, timeouts, 5xx, 408, 425, 3xx; a 409 ("already exists") and a 2xx
    whose body fails the schema ("This sale was recorded. Check Today.") offer Open Today and clear the
    basket only after the cashier confirms. The attempt lives in this tab's `sessionStorage` under
    `shopkeeper.sale.<user id>.<business id>`, validated on restore with the generated `saleCreateSchema`
    plus basket limits (invalid: key removed). A tab switch, a reload or a lost write to storage keeps
    the same locked cash step (cash, quick amounts and basket locked, Complete sale re-sends the same
    body; "Cancel this sale" asks the cashier to check Today first). While an attempt may exist,
    **Switch business** and **Sign out** are disabled with a "settle the sale first" note.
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
  sign-in writes nothing to `localStorage` or IndexedDB. Stock and device data (later
  slices) need their own decision before they are stored on the phone. The one selling exception is the
  possibly-recorded sale above (tab-only `sessionStorage`).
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
