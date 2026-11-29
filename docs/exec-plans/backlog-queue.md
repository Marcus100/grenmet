# Backlog queue: every open issue and pull request, in build order

**Status:** Active plan; owner instruction of 2026-11-29 (pause staging and unplanned work, implement and close everything)  
**Owner:** Barrels Grenada  
**Last updated:** 2026-11-29 (wave 0 done; upgrade track U and moonshots M added on the owner's instruction)

Owner instruction, 29 Nov 2026: staging promotion and unplanned new work are paused, and every open issue and pull request is to be implemented, then closed. This file is the single order that agents (Claude Code and Codex) follow.

**How to use it**
- Take the first unchecked item whose dependencies are met and that needs nothing from the owner.
- Claim the issue before building (`docs/agents/workflow.md`).
- Land it through a PR into `dev`, then tick it here in the same PR (or the next one).
- When an issue is fully done, close it with a note naming the PR.
- Questions for the owner are collected in [Owner decisions](#owner-decisions), and actions only the owner can take are in [Owner actions](#owner-actions). Items that wait on them are marked **(owner)**.
- New findings made while building go into the right wave below, not into new issues, unless they need their own discussion.

Sizes: **S** under half a day, **M** 1-2 days, **L** 3-5 days, **XL** must be split first. Every issue was read in full and checked against `origin/dev` on 29 Nov 2026.

## Wave 0: close what is already done
Each is closed with a note giving the evidence.
- [x] #364 and #976, oversized modules: duplicates of #1042, with their file lists folded into it.
- [x] #433 worktree removal: `scripts/agents/worktree-clean.mjs` exists.
- [x] #506 pnpm setup hang: `bootstrap-pnpm.sh` uses corepack with a timeout.
- [x] #591 lock-push gate: `.husky/pre-push` skips the gate for agent locks.
- [x] #722 SURFACE pins: all on dev.
- [x] #746 Trivy (Debian 12): the base image is now trixie, uv is fixed, and the remaining findings have no fix upstream.
- [x] #977 cleanup risks: only one ADR-0047 TODO is left.
- [x] #1408 transitions decision: shipped (cab761eff, 22c4da808, #1426).
- [x] #1540 CI health report: stale weekly report.
- [x] #1976 release-plan decisions: recorded. Its three follow-ups are in Wave 4.
- [ ] #1373 profile fundamentals: close once ADR-0058 is checked against the bullets. The build lives in #1654 and #1377.
- [ ] #1665 notifications stories: close after verifying 6.3 end to end.
- [x] #1799 release pre-flight: confirmed that the skill reads dev CI; closed.

## Track U: upgrade everything (owner, 29 Nov: "everything upgrades")
Every JavaScript, Python, runtime, image and Action dependency goes to its latest version. Majors get a proper migration. Each group is its own PR. PRs that touch lockfiles or workspace files are owner-merge; `uv.lock` alone is not. Inventory on 29 Nov: 37 npm packages outdated (16 patch, 14 minor, 7 major) and 20 Python packages.
- [ ] U1 npm patch/minor: PR #2080 lands 11 of them. The rest follow (excluding Biome and ultracite, which are U4). **(owner merge)**
- [ ] U2 Python patch/minor, plus fastapi 0.165 (cap raised): copernicusmarine, coverage, fakeredis, hypothesis, lxml, pydantic, pyotp, resend, ruff, scalar-fastapi, schemathesis, signxml. boto3 is held back by a dependency's pin; find which one.
- [ ] U3 Python majors, one PR each with the migration: httpx 0.29, SQLAlchemy 2.1, redis 8, sentry-sdk 3, stripe 17.
- [ ] U4 lint: Biome 2.6.9 and ultracite 8.3.1 (#2021). About 730 places: 673 `useImportType` autofixes, then CSS specificity, complexity, Tailwind order, formatting and nested ternaries by hand. The bump goes last.
- [ ] U5 npm majors, one PR each:
  - [ ] TypeScript 7 (`tsconfig*.json` edits are Ask first);
  - [ ] kubb 6 family (PR #1643, #1859);
  - [ ] msw 3;
  - [ ] @testing-library/jest-dom 8;
  - [ ] graphql 17;
  - [ ] posthog-node 6 (PR #1644). **(owner merge)**
- [ ] U6 runtimes: Python 3.14.10; Node 26; pnpm; uv; Postgres and Redis images; Debian 13 images (#1437).
  - **(owner merge** for `package.json`, `.npmrc` and `pnpm-workspace.yaml`)
  - `turbo.json` and `tsconfig*.json` are Ask first.
- [ ] U7 GitHub Actions pins and Docker image digests; Traefik 3.8 (PR #1994). **(owner merge)**
- [ ] U8 the other Python projects: geonetcast and weather collectors; vendored SURFACE stays pinned to upstream.

## Moonshots (owner, 29 Nov: goals that sound a little delusional)
Each starts by measuring today's number, then sets the target and reports honestly how far it got.
- [ ] M1 **100x faster.**
  - Measure: dev CI time to green, deploy time, API p95 per route, slowest page loads.
  - Then attack the biggest: CI path selection (#1634), changed-only deploy, SQL hot paths (EXPLAIN on the 20 slowest routes), cached public reads, smaller client bundles.
  - Target: CI under 2 minutes for a one-file change.
  - **(owner merge** for CI path selection and changed-only deploy: `.github/` and `scripts/ci/`)
- [ ] M2 **Delete half the codebase without breaking anything.**
  - Dead-code inventory: unused exports and files (TS), unreachable Python, retired routes and apps, duplicate helpers, old migrations squashed where safe.
  - Each deletion is proven safe by a callsite grep, tests and coverage, and is reversible through git.
  - **Each deletion batch is owner-approved before merge.**
  - Squashing old migrations is a destructive schema change: Ask first.
  - Target: 50% fewer first-party lines. **(owner: approve the dead-code tools, which are new dependencies)**
- [ ] M3 **Every bug we ever fixed becomes a property test.**
  - Mine every `fix(...)` commit and every closed bug issue.
  - For each, write a Hypothesis (Python) or fast-check (TypeScript) property that fails on the parent commit and passes after.
  - Target: 100% of fixed bugs covered, each checked against the old code. **(owner: fast-check is a new npm dependency)**
- [ ] M4 **Find every implicit invariant; prove it or find a counterexample.**
  - Sources: DB constraints, state machines (#1181), money and booking rules, erasure rules, permissions.
  - Write each as an executable property, checked with Hypothesis stateful testing.
  - Where it fits, a solver-backed proof of the invariant.
  - Each counterexample becomes a bug fix.
  - Target: a written, tested list of every invariant. **(owner: a solver such as z3 or CrossHair is a new dependency)**

## Wave 1: unblock the pipeline (PRs, CI and tooling)
- [ ] PR #2080 npm minor/patch group: fix `useImportType` per package with `biome check --write`, then CI. **(owner merge)** Closes #2021.
- [ ] PR #1643 kubb 6: redo as one Kubb-family upgrade with a regenerated client and a drift check, and fold in #1859 (the generated `index.ts` is over Biome's 1 MiB limit). **(owner merge; `biome.jsonc` is Ask first)**
- [ ] PRs #2059, #1644, #1994: green. **(owner merge; #1994 on a weekday, then check that the proxy starts on staging)**
- [ ] #2076 flaky docs-gate password: S.
- [ ] #2011 migration tests pin revision literals: S.
- [ ] #2043 `check-api-breaking` prints "CI runs oasdiff" on success: S.
- [ ] #2070 api-client `dist` missing in fresh worktrees (`prepare` build): S.
- [ ] #1971 Codex instruction budget: make `format.sh` executable now; trim the root and bookings `AGENTS.md`. **(owner merge)**
- [ ] #2033 pre-push lints files the branch does not own: this unblocks pushing #1740 and #1668. **(owner merge: `.husky`, scripts)**
- [ ] #1720 husky wrappers in linked worktrees. **(owner merge)**
- [ ] #432 guardrail test against stray `@pnpm/exe` lock entries, plus a stack-doctor check: S.
- [ ] #828 screenshot capture waits for hydration: S.
- [ ] #2026 `pnpm --dir` guidance and a resolved-root check: S. **(owner merge for the docs)**
- [ ] #490 skill-evals sampling and a clear worktree error: S.
- [ ] #2023 a cancelled Biome run reads as a failure (aggregate job). **(owner merge)**
- [ ] #2019 the base-image mirror only fetches what is missing. **(owner merge)**
- [ ] #816 mirror traefik, adminer, socket-proxy, postgres and redis to GHCR: M. **(owner merge)**
- [ ] #2069 content-collections globs in `biome.jsonc`: S. **(owner OK, Ask first)**
- [ ] #2004 Dependabot triage tracker: close when the PRs above are resolved.

## Wave 2: security and privacy
- [ ] #2028 `erase_contact` re-applies today's rules (remove the early return): S.
- [ ] #2002 mail paths with no organisation: docstrings, and verify the three worker paths: S.
- [ ] #1972 Studio wording for removed photos. Then #2014: refuse to serve unreferenced uploads (fail open, with an alert). Then #2016: a written `*_file_id` convention and guard.
- [ ] #1981 cross-business cap on emailed codes (about 10 per hour per address): S.
- [ ] #2075 customers can turn off the reminder to book again (manage page, one-click link, RFC 8058): M.
- [ ] #544 widen the `TRUSTED_WEB_SECRET` distinctness check: S. **(owner merge)**
- [ ] #624 the agent-lock exemption checks for a parentless empty-tree commit: S. **(owner merge)**
- [ ] #528 organisations low follow-ups (L2 test, 409 wording, superuser audit test): S.
- [ ] #915 Traefik `aliasHeadersStrategy`: S. **(owner decision)**
- [ ] #1287 surface requirements pinned by hash: S.
- [ ] #1657 domains and API review:
  - [ ] agent: route zoning audit, a higher HSTS setting, and CSP enforcement on admin;
  - [ ] **(owner)** certificate choice for unbuilt hosts (recommendation: explicit DNS records only), the www redirect, and the hr 403.
- [ ] #636 tropical systems: append-only trigger or REVOKE migration, and a required reason. **(owner decision, items 5 and 10)**
- [ ] #2007 account deletion and business contacts, then #1986 slice 2 (online buyers on contacts). **(owner decision)**
- [ ] #1629 the remaining raw-address stores, a 90-day outbound-email retention, and the deletion email. **(owner decision)**
- [ ] #733 the low-severity gdal alerts in the offline receiver tooling. **(owner decision: accept with a re-check date)**

## Wave 3: reliability
- [ ] #2015 billing reminder stage marked before its mail is queued: M.
- [ ] #2073 rollback preflight for the other databases (`core.sh`): M. Per-history lineage comes later.
- [ ] #517 the Stripe call moves out of the drain transaction's locks: M.
- [ ] #537 `seed_staging_demo` lock, verified-member check and scoping tests: S.
- [ ] #1147 migration lint (check overlap with `test_migration_safety.py`) and a restore-drill rehearsal: M.
- [ ] #1144 agent half: `OnFailure=` on the collector, and per-feed stale checks: M.
- [ ] #627 marine 05:00 overdue-sweep coverage test: S.
- [ ] #634 green-alerts web pre-check for the Watch/Warning notice kind: S.
- [ ] #1414 API consistency (pool options, token helpers, version, `lazy="raise"`): M.
- [ ] #367 suppressions audit, in batches: M.
- [ ] #1181 explicit state machines, the four open bullets: M.

## Wave 4: Bookings and Babydoll
- [ ] #1978 block a slot from the agenda: M.
- [ ] #1977 import an external calendar's busy times (per provider; reason hidden): L.
- [ ] #1966 aborted view transition on the Studio booking page: S.
- [ ] #1377 remainder:
  - [ ] configurable reminder lead time;
  - [ ] Studio customers list and basic reports;
  - [ ] guest-booking claim on sign-up (ADR-0058);
  - [ ] RSVP in the reminder.
- [ ] #2054 salon gaps (close the tracker at the end):
  - [ ] inspiration photo;
  - [ ] per-stylist prices;
  - [ ] processing time;
  - [ ] waitlist;
  - [ ] gift cards and packages (needs payments).
- [ ] #1952 short booking references, plus Studio search; shorter guest links with legacy links still working: L, split.
- [ ] #1976 follow-ups:
  - [ ] the reviews feature;
  - [ ] a test that an unknown business type renders;
  - [ ] the brand-contrast fallback check.
- [ ] #1669 Bookings stories BK-20, BK-23, BK-26, BK-33, BK-35, and the Studio bell. **(owner decision, BK-23)**
- [ ] #1808 roadmap children, then keep it as the tracker until each is built.
- [ ] #2051 ADR for booking shapes, then capacity → at the customer's place → resource → stays → tables → queue. **(owner decision: order)**
- [ ] #1975 Turnstile on public booking creation. **(owner decision)**
- [ ] PR #1740 commerce slice 0: rebase, verify the Codex cross-organisation price finding, security review. Needs #2033.
- [ ] PR #1668 WiPay, then #1671 follow-ups and #1663 (close the tracker). **(owner: WiPay written confirmation; CodeQL MD5 decision)**
- [ ] #1372 Fygaro / Republic ePay adapter. **(owner: merchant account)**
- [ ] #1670 Babydoll week-one watch; close around 5 Dec. **(owner: late-fee amount and deposit wording)**

## Wave 5: platform
- [ ] #1651 and #1664 per-app subscriptions (audit, XCD presentment, invoice/bank transfer, per-business flag, live gate). **(owner decision: grace period and free first month)**
- [ ] #1658 Stripe Connect follow-ups: items 4, 5 and 7, plus the docs half of 6. **(owner: item 3)**
- [ ] #1660-#1662, #1666, #1667 requirement stories: file each remaining story as a child, build it, close the umbrella. **(owner decisions: level per business or platform-wide; retention periods)**
- [ ] #1655 admin roles and keys, step-up MFA, second approver, health cards, people tools. Then #1656: move screens out of the GMS portal (one host at a time). **(owner: Cloudflare Access, DNS)**
- [ ] #1335 account app: storage origin in CSP `img-src`, a shared `/api` proxy package, moving pages from auth. **(owner: Cloudflare origin script, production secret)**
- [ ] #1654 game-style account page (level/tier API): L.
- [ ] #1900 organisation data export (per-domain registry, async job, signed download): L.
- [ ] #960 passkeys (dependencies approved 8 Nov): L.
- [ ] #1901 Microsoft organisational sign-in: ADR first. **(owner: Entra app, GAA IT)**
- [ ] #1761 HR app additive routes: S.
- [ ] #990 payroll bank account numbers (encrypted, payroll-only, audited): L. **(owner: new encryption key secret)**
- [ ] #1623 Events organiser links and Settings page: M. Also #916 `orders_pending` in the cancel summary: S.
- [ ] #810 events category clearing and the duplicate `access` parameter. **(owner decision)**
- [ ] #1317 long jobs report progress and can be cancelled: M.
- [ ] #1319 user-guide screenshots from a list: S.
- [ ] #1688 production site audit: file the remaining ~10 items as children. **(owner decision: docs quickstart)**
- [ ] #1149 CMS and GMS admin in sync (ADR, issue slots, pictures, `full_name`, pin-until): L.
- [ ] #1150 GMS homepage design pass. **(owner: first area; skill edits are owner-merge)**
- [ ] #1197 GMS products review remainder (audit D/E/F, stale-data labels, permanent URLs, moon fields): M.
- [ ] #1721 HR sign-in and CAP desk cutover deploy wiring. **(owner merge and HR secret)**
- [ ] #1703 Printix scanner error reporting. **(owner decision)**

## Wave 6: GMS, CAP and weather
- [ ] #909 edit and delete predefined areas: S.
- [ ] #910 share buttons on public alerts: S.
- [ ] #912 webhook management: M. Then #907: per-channel delivery view and republish: M.
- [ ] #1308 OASIS event terms and icons, behind a flag: L.
- [ ] #911 basemap on the static warning image. **(owner decision: source)**
- [ ] #991 Weather records page from eRegister monthly statistics: L. Then #992: Climpact indices (precipitation → temperature → percentile). **(owner decision: baseline period)**
- [ ] #632 eRegister speed-ups, a per-station aerodrome setting and a shared METAR parser. **(owner: WMO/ICAO documents for the table check)**
- [ ] #1259 testing plan phase 2: soft-404, CAP, product and HR-inbox journeys; axe on staff pages; MSW pilot. **(owner: `STAGING_E2E` secrets)**
- [ ] #1311 WMO delivery figures for 78958; #1309 missing-hour view; #1492 TAF to IWXXM: M-L each.
- [ ] #1314 on-site push agent (ADR reusing ADR-0060), then #1315 setup codes: XL, split.
- [ ] #913 CAP to WIS2, after #928. **(owner: droplet and station ID)** Also #914 CAP signing. **(owner: certificate)**
- [ ] #1310 automatic value checks. **(owner: Met office thresholds)**
- [ ] #619 SURFACE and 78958 identifier, and #1313 the AWS CSV comparison. **(owner: GMS answers)**
- [ ] #918 CAP desk acceptance, and #1918 the escalations 404. **(owner: sign-in run)**

## Wave 7: airport operations programme (#1873, ADR-0067)
Check first whether the airport-ops session is still building these. The last landing was #2041 on 28 Nov. Follow the programme's phase order:
- [ ] #1875 ops log: category notifications, structured fields and the shift handover PDF.
- [ ] #1876 incidents: the public report form.
- [ ] #1877 cases: anonymous concern form, reminders and plan approval.
- [ ] #1884 contact groups, then #1885 operational alerts (no text messages until #1902), then #1886 bulk email.
- [ ] #1880 work orders and assets (XL, split), then #1881 inspections, then #1882 QR codes.
- [ ] #1878 hazards, indicators and audits; #1879 programmes.
- [ ] #1883 configurable forms and permits; #1892 public request forms (split); #1893 surveys.
- [ ] #1888 passes (split); #1889 parking permits; #1890 training matrix; #1891 staff portal.
- [ ] #1894 purchase orders; #1895 NOTAM requests; #1896 wildlife; #1897 runway condition reports; #1887 status board.
- [ ] #1898 tenancies, then #1899 board portal (after controlled documents).
- [ ] #1902 text-message alerts, and #1903 persons of interest. **(owner decisions; recommended: neither for now)**
- [ ] #1873 tracker: close when its children are done.

## Wave 8: delivery speed and operations
- [ ] #1634 with #1239 folded in: fastest safe path (path-based selection, auto staging on green dev, release command, auto rollback, changed-only deploy). **(owner merge for each workflow)**
- [ ] #750 remaining time-to-green levers, and #1141 staging on every merge. **(owner: secrets, GitHub App, rulesets)**
- [ ] #1437 toolchain upgrades in three groups, with #1427 folded in for the Debian 13 and Docker cache work. **(owner: remote branch deletion; `turbo.json` is Ask first)**
- [ ] #1416 tiered backup retention, with the WAL-G work.
- [ ] #2073 later half: per-history lineage.
- [ ] #2003 hook-enforced agent-rules lane; #2001 and #2018 heavy wrapper; #2022 review dispatch; #2025 tracked release notes; #1944 CodeRabbit decision (about 10 Dec); #1617 factory hook gaps. **(owner: hooks and home scripts)**
- [ ] #1839 move to the barrelsgd organisation. **(owner, after 5 Dec)**

## Wave 9: large refactors
- [ ] #1042 one pure-refactor PR per file, each with `API-Contract: unchanged`:
  - [ ] `payments/service.py`;
  - [ ] `cap/service.py`;
  - [ ] `events/router.py`;
  - [ ] bookings `schemas.py`, `router.py` and `service.py`;
  - [ ] `eregister/rules.py`;
  - [ ] `hr/payroll/service.py`;
  - [ ] `product-desk.tsx`;
  - [ ] `booking-flow.tsx`.

## Owner actions
These are things only the owner can do: secrets, servers, accounts, clients, and merges of enforcement files.

**Urgent**
- #1200 load the 2027 Prickly Bay tide table on staging, then production. Due 1 Dec.
- #1427 delete three superseded remote branches.
- #2034 fix the production `public_site` row for Babydoll.

**Monitoring**
- #1143 `SENTRY_AUTH_TOKEN`, the worker heartbeat URL, and the Better Stack plan.
- #1144 `SENTRY_CRONS_ENABLED`.
- #1582 maintenance variables.
- #1441 sudoers rule.
- #932 phone push.
- #1856 Sentry cron seat.
- #644-#648 read-only inputs for the daily audit: Sentry token, database aggregates, telemetry, secret-expiry list, backup listing.

**Edge and security**
- #859 confirm the origin firewall.
- #935 authenticator enforcement.
- #936 Stripe live webhooks and the backfill.

**Clients and outside parties**
- #379 HR acceptance journeys and GAA HR inputs.
- #937 payroll questions to GAA.
- #934 lawyer review of the privacy page and terms.
- #929 GeoNetCast receiver access.
- #931 Meta setup.
- #928 wis2box droplet and station ID.
- #914 CAP signing certificate.
- #1310 and #1313 Met office answers.

**Infrastructure**
- #1371 remove PostgreSQL dumps; give the go.
- #1251 log retention choice.
- #1240 GMS menu questions.
- #1318 data retention table.

## Owner decisions
Each has a recommendation. They are asked in rounds while building, in the order of the waves above. Answers are recorded on the issue.

| Issue | Question | Recommendation |
|---|---|---|
| #2007 | Account deletion and business contacts | Keep an anonymised handle, plus an opt-in "ask businesses to erase me" |
| #1975 | Turnstile on public booking creation | Always required; during an outage, accept only with an emailed code |
| #1629, #1666, #1318 | Retention periods | Outbox 90 days; events 2 years; audit 7 years; erase subscriptions and invitations on deletion |
| #1971 | Codex instruction budget | Trim, do not raise |
| #1859, #2069 | Edit `biome.jsonc` (generated-file size, content-collections globs) | Yes |
| #915 | Traefik header aliases | Drop aliased names |
| #636 | Tropical system rename/merge/close permission; `actor_name` retention | Separate key; same retention as revisions |
| #733 | gdal alerts | Accept, re-check in 3 months |
| #810 | Can an event category be cleared? | No: change, but not clear |
| #911 | CAP basemap | Bundled static image |
| #992 | Climpact baseline | 1991-2020, or the longest complete 78958 record |
| #1661 | Level per business or platform-wide | Platform-wide, with per-business badges |
| #1664 | Subscription grace period, free first month | 7 days; first month free |
| #1669 | BK-23: may staff confirm, cancel and enter bookings? | Own diary only; managers confirm |
| #1688 | Docs quickstart page | Hide until staff accept |
| #1703 | Printix scanner errors | FastAPI client-error intake |
| #1856 | Sentry cron seat | Move it to drain-outbox, plus a Better Stack freshness probe |
| #1251 | Container logs | Keep local; raise retention |
| #2051 | Booking shape order | Approve; queue waits for a client |
| #1902, #1903 | Text-message alerts; persons-of-interest list | Neither for now |
| #2022 | How builders get reviews | Explicit "needs review" hand-back |
| #2025 | Track release notes in the repo | Yes |
| #1839 | When to move to the barrelsgd organisation | After 5 Dec |
| #1944 | Keep CodeRabbit | Only if it found something the reviews missed |
| PR #1668 | WiPay MD5 (CodeQL) and live approval rules | Accept MD5 as provider-mandated; live approval needs a webhook secret and the owner |
