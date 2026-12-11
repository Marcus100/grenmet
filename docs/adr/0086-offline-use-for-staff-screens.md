# ADR-0086: Which staff screens must work offline

## Status

Proposed 11 Dec 2026 (refs #2905, checklist point 8 of #2872). Nothing here is
built. The owner accepts or changes the list in the pull request. It applies
decision 2 of [ADR-0079](0079-airport-and-met-ecosystem.md), which already
sends department-app work to an outbox, and does not change it.

## Context

Staff use Barrels on phones at an airport, in a terminal and on the apron,
where the connection drops. A signal that fails while someone is recording a
cleaning visit or a bus run must not lose the entry. Building offline support
costs real work and storage and security decisions, so each screen needs a
reason before it gets it.

The 8 Dec 2026 baseline on #2872 measured public pages on slow 3G (400 ms,
400 kbit/s): first paint from 1.8 s to 9.3 s, one page never painting in 22 s.
Signed-in staff screens were not measured. #2905 adds that profile to the
staging journeys (public pages only) but no offline behaviour.

## Evidence

- **Facts:**
  - ADR-0079 decision 2: offline work goes into an outbox, and every punch,
    scan and trip event carries an idempotency key, the device time, the server
    receipt time and the location accuracy; the server is authoritative.
  - `packages/pwa-kit` already holds a punch outbox (queued punches expire after
    12 h pending, 24 h refused). The Events scanner (`apps/pwa/printix`) already
    works offline with Dexie and Serwist.
  - The Janitor app keeps only `sessionStorage` today and says offline visits
    (#2893) need their own storage decision. The Sales bus app shows a banner and
    keeps failed entries on screen with a retry; selling offline is not built.
    The Bus crew app (`bus.barrels.gd`) is not yet built.
- **Interpretation:**
  - A screen needs offline use when the person records something at a moment
    and place that cannot be redone later and connection is unreliable there.
    Medium (reasoning, not measured on a device).
  - A screen that reads or decides on live shared state (a duty manager's
    picture, an approval) is wrong when stale, so it should say it is offline,
    not show old data as current.
- **Uncertainty:** real signal on the apron and in the cargo area is not
  measured; the owner or a contractor lead should confirm where it fails.

## Decision (proposed)

Each staff screen is one of three kinds.

**Works offline** (writes queue in the pwa-kit outbox and sync when the
connection returns, with a visible "waiting to send" count):

| Screen | Why |
| --- | --- |
| eRegister observation entry | An observation has a time that cannot be re-taken; the 78958 hourly schedule continues without signal. Queued entries keep the observation time. |
| Janitor: scan, photo and problem report | Done at the toilet or gate, often in the terminal's weak signal; the photo is the proof. |
| Bus: driver run events (start, stop, passenger count) | Done in the vehicle, on the road, where signal drops. |
| Me tab: clock-in and clock-out | Already in the outbox (ADR-0079). |

**Shows the last copy, read-only** (cached, labelled with when it was read):
the worker's own roster and the day's cleaning or run list, so a worker with no
signal still sees today's task. Nothing on these screens can be edited offline.

**Online only, with a clear offline message** (no stale data shown as
current): HR (leave, payslip approvals), the Operations Center, the CAP desk and
the aviation products desk. Their value is the live shared state or an approval
that must be seen at once; an offline edit could clash with another person's.

## Consequences

- Each "works offline" screen needs its own storage decision before building
  (what is kept on the phone, for how long, cleared on sign-out), as the Janitor
  app's rules already say. The outbox rules of ADR-0079 apply unchanged.
- The online-only screens get a shared offline banner and keep unsent text on
  screen; no outbox.
- Not decided here: how long a queued observation may wait before eRegister
  refuses it (the pwa-kit 12 h and 24 h limits are the starting point).
- If the owner changes the list, this record is amended before building.
