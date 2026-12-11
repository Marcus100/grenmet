# Janitor (`@barrelsgd/pwa-janitor`)

Port **3061** (local dev only). Static export (`output: "export"`, written to
`out/`), a Barrels product for any cleaning organisation (ADR-0079 decision 2;
its first customer is a janitorial contractor that serves several client sites,
#2926). Created with `pnpm new:pwa` on the shared phone-app kit
`packages/pwa-kit`: read `packages/pwa-kit/AGENTS.md` before changing a shared
part. Public address: `https://janitor.barrels.gd/<org>` (the organisation's
slug as a path, ADR-0079 decision 3), staging `https://janitor.staging.barrels.gd`
(Cloudflare Pages, one project per environment, ADR-0073). Nothing in the
repository deploys it; the Pages projects, custom domains and redirect allowlist
entries are owner steps, and their status is kept in `docs/deployment.md`,
"Shop Keeper and Salesbus (Cloudflare Pages)".
Lane spec: `docs/design/janitor.md` (Plain brand). API: the `janitor` app in
`apps/api/fastapi/src/auth/apps.py`; janitorial data in
`apps/api/fastapi/src/janitorial/AGENTS.md`.

## What exists (scaffold, #2891)

- **Sign in** (`sign-in-screen.tsx`, `src/lib/janitor-api.ts`): a work email and
  an emailed code through `/auth/apps/janitor/email-code/*`. The account needs the
  `janitor-member` role (sign-in only; janitorial roles and building grants are
  separate). An account switcher comes later (#2925); keep room for it.
- **Session** (`src/lib/session.ts`, `JanitorSession`): the Salesbus rules
  (ADR-0061). Access token in memory and renewed before it ends; session token in
  `sessionStorage` under `janitor.session`; a refused refresh returns to sign-in;
  sign-out revokes on the server, then clears the tab even if that call fails.
- **Today** (`today-tab.tsx`, `src/lib/cleaner-api.ts`): today's shifts and their
  areas (`GET /janitorial/me/shift-assignments`, `/me/visits`), each area Done, open
  ("Mark done") or not visited; "No shift today"; a failed load says so with "Try
  again". Scan an area's label (`scan-panel.tsx`, pwa-kit `BarcodeCamera`,
  `qr_code`; token from `/a/<token>` or bare, `src/lib/label.ts`) starts a visit;
  422, 403 and 409 have their own plain wording. "Report a problem"
  (`problem-form.tsx`): area, one of 7 categories, 1-1,000 characters, no photo yet.
  **No signal** (ADR-0079 offline amendment): a scan, "Mark done" and a problem report
  that fail for want of signal (or `navigator.onLine` false) wait in the pwa-kit work
  outbox (`src/lib/work-queue.ts`, `use-work-queue.ts`, `waiting-work.tsx`; localStorage): "N waiting
  to send", "Done, waiting to send", sent in order once on `online`. A queued report
  and a queued scan keep the `idempotencyKey` of their first try (the API files each once); a replayed scan that meets another open visit is a refusal; a refusal after reconnect (label, shift, report)
  stays on screen with "Dismiss". Expiry 12 h pending, 24 h refused. **Coupling (#3590):** the API sweeps unattached `janitorial-photo` uploads older than 24 h (`src/janitorial/photo_sweep.py`), which is safe only because this outbox gives up after 12 h; never let a queued photo attach later than that, or raise the 12 h without raising the sweep age. A refresh that fails
  keeps the list already on screen. Cold start with no signal still shows "Try again"
  (Today is not cached). **Clock in** (per shift, shown while the API's window is open: 15 minutes
  before the start to 30 after the end): `POST /janitorial/me/shift-assignments/{id}/clock-in`
  with a per-shift idempotency key kept in memory only, so a retry after a lost
  answer is safe; a 200 duplicate or a 409 reads "You are clocked in"; 403 explains
  the window; no connection keeps the button. It does not use the punch outbox
  (that carries `/hr/clock` tokens), so it is online only. **My reports** (`my-reports.tsx`, `GET /janitorial/me/problems`): area, kind, words, Sent or Sorted; "Try again" on failure. Not yet built (#2893): photo proof (online `GET /me/photo-upload`, then offline blobs) (`GET /me/photo-upload` first;
  `ready: false` must still allow "Mark done") and opening a label
  with the phone's own camera (the `/a/<code>` link still lands on `/`).
- **Me** (`me-tab.tsx`, `src/lib/me-source.ts`): name, email, Sign out, and the shared Me tab
  from `packages/pwa-kit` (#2890). Clock-in is hidden (`clock={false}`) until cleaners have
  their own (#2892); `punchSender` and the outbox (`use-punch-outbox.ts`, above the tabs, in
  `sessionStorage`, wiped on sign-out, session end and a different person) are ready, my shifts (`/janitorial/me/shift-assignments`),
  notices (`GET /notifications`) and active warnings (`/api/cap/warnings`). Janitor is a
  contractor worker kind: no payslips or leave. Telling employees apart needs
  `/hr/me/employment` with an organisation id (#2892).
- **Addresses:** the app has one page. Every other path, including `/<org>` and an
  area label's `/a/<code>`, is the export's `404.html` (`src/app/not-found.tsx`),
  which opens `/`. Reading the organisation or the area code is #2892 and #2893
  work. Never hard-code or default an organisation slug; tests use placeholders
  such as `example-cleaning`.
- **Install hint** (`today-tab.tsx`): from the third visit (`afterVisits={3}`)
  until the app has a moment of value (the first recorded visit, #2893).

## Rules

- **Storage: `sessionStorage`,** plus two `localStorage` keys: the install hint's
  record (`pwa-kit.install.janitor`) and the waiting-work queue
  (`janitor.work.<user id>`, ids only, no email). Nothing else in
  `localStorage`, IndexedDB, a service-worker cache or a URL
  (`src/components/janitor-app.test.tsx` proves it). The work queue
  survives closing the app; it is wiped on sign-out, session end, and (everyone else's keys)
  when a person signs in. Queued photos need blobs and go to IndexedDB in a follow-up.
- Everything stays static: no server actions, no route handlers, no API logic in
  the app. Backend logic goes in FastAPI (`src/janitorial/`).
- `src/env.ts` is the only place that reads `process.env`. `NEXT_PUBLIC_API_URL`
  is the API origin (https, or http on this machine only); unset means "not
  connected" and the app calls nothing.
- Calls use `@barrelsgd/api-client` only; a response must pass the generated Zod
  schema or it is a failure, never data.
- Never name a customer organisation in code, tests or docs.
- Words a cleaner reads never carry issue numbers; keep issue references in code
  comments (`src/components/janitor-app.test.tsx` checks the screens).
- Colours: `--color-pwa-*` in `src/styles/app.css` only. Never `--gm-*`.
- `public/_headers` allows the production API origin in `connect-src` and nothing
  else; the build ends with `pwa-kit-pages-headers`, which writes the build's API
  into `out/_headers` and refuses a wrong-environment build on Pages. Never write
  a staging origin into `public/_headers`. `public/_headers` sets
  `Permissions-Policy: camera=(self)` (area scans use the kit's reader, which also
  needs `'wasm-unsafe-eval'` in `script-src` and `pwa-kit-copy-zxing` before dev
  and build).
- Hosting files: `/_next/static/*` is cached for good, the manifest is `no-cache`,
  and there is no service worker. Do not add `public/_redirects`.
  `src/pages-files.test.ts` checks all of this.
- Main controls 56 px; nothing smaller than 44 px; inputs 16 px or more.
- Tests: `pnpm --filter @barrelsgd/pwa-janitor test`; type check
  `pnpm --filter @barrelsgd/pwa-janitor type-check`. Dev: `pnpm dev:pwa:janitor`
  (host only).
