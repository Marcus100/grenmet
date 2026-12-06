# ADR-0074: Bishop: a sourced knowledge assistant and the knowledge base behind it

## Status

Accepted 5 December 2026 by the owner ("do what you want. follow best
practice"); the coordinator's decisions under that direction are recorded on
#2739 and each is reversible. Section 9 records the owner's later direction
the same day: Bishop is "basically a small popup or app people can use", and
it must be possible to disable it. Builds on ADR-0014 (Barrels Core), ADR-0020
(feature flags), ADR-0025 (route zones), ADR-0033 (data ownership) and
ADR-0037 (monitoring vendors). Changes none of them.

## Context

The owner asked for a Barrels assistant named Bishop: people ask a question
about an industry or an organisation and it answers from a knowledge base.
It is the first build of "Barrels Knowledge" in
[the AI strategy](../strategy/barrels-ai-strategy.md), which lists retrieval
with citations and organisation-scoped search as "Not present". This record
comes before any code (slice 0 of #2739).

## Evidence

- **Facts (high):** the strategy asks for vendor portability, auditable AI,
  cost per organisation and "existing stack first" (PostgreSQL before a new
  datastore). ADR-0014 says applications never call a model provider's
  software kit directly. No hosted model is chosen in the repository.
- **Facts (high):** one account per person, organisations joined as roles,
  clients separate by default, and Barrels sees anonymous totals unless a
  client opts in (owner, 5 December 2026, #2732).
- **Facts (medium):** Grenada's Data Protection Act, No. 1 of 2023, is passed;
  its commencement order is unverified (`docs/grenada-ict-law.md`). The
  repository builds to it regardless.
- **Interpretation (best practice):** an assistant that cites sources and
  refuses individual cases is safer and easier to test than one that writes
  freely; search quality should be measured before adding a model.
- **Uncertainty:** whether full-text search is good enough, and what a model
  costs per month at real use. Both are settled by measurement, below.

## Options considered

| Choice | Chosen | Lost, and why |
| --- | --- | --- |
| Shape | General information with sources; people decide | A case assistant that reads a person's records: needs identity, raises legal risk and makes wrong answers costly |
| Home | A `knowledge` module in the FastAPI monolith | A separate service or hosted search product: new infrastructure, a second place for organisation rules, a monthly bill |
| Search | PostgreSQL full-text search first | A vector index (pgvector, similarity search over number lists) from day one: needs an embedding model, so cost and a vendor arrive before any proof of need |
| Filling | Fetch public pages by URL list or sitemap | Copying files from a private store: private text could reach a public repository or a public answer |
| Answers | Passages first; model wording later behind a switch | Model answers from day one: no baseline to compare, and spend before the test set exists |
| Surfaces | One route and one rule set behind a popup and a page | A separate assistant per app: rules drift apart and each copy needs its own tests |
| Switching off | Not rendered and not loaded | Hiding the button with styling: the code and requests still load for people who said no |
| Model | One provider abstraction | A vendor's kit called from the module: breaks vendor portability |

## Decision

### 1. What Bishop is

Bishop gives general information from named sources. It informs; people
decide. It never determines one person's case (a booking, payment, claim or
record): such a question is recognised and handed to the organisation's staff
or the right screen. It takes no actions.

### 2. Invariants

| # | Rule | Enforced by | Tested by |
| --- | --- | --- | --- |
| 1 | Classify before retrieval and before any model call | One entry function classifies by fixed rules first; search and the model client are reachable only through it | Personal questions in the golden set return the hand-off, with search and model stubs asserting zero calls |
| 2 | Every factual answer shows source and date, or says it cannot confirm | Response schema requires a source URL and retrieved date on every passage; no passages means the "cannot confirm" reply | Schema test; citation rate in the golden set |
| 3 | Nothing personal is kept from a question | No question text or identity column exists in the module's tables; logs record outcomes only | Model test for the column list; log-capture test |
| 4 | Useful with no model | The model switch is off by default; the route works with no provider configured | The whole suite runs with the switch off |
| 5 | Organisations are separate | Every row carries an organisation; queries filter by the caller's organisation plus the public set; sharing is a recorded grant | Cross-organisation test: another organisation's passage is never returned |
| 6 | Public sources only at first | Ingestion accepts only public `https` pages and obeys robots rules; no file upload | Ingestion tests refuse private addresses, sign-in pages and disallowed paths |

### 3. Where knowledge lives

A `knowledge` module with three tables: sources, documents and passages.
Each passage carries its source URL, retrieved date, licence and owner.
Routes follow ADR-0025: `/knowledge/public/*` to ask, `/knowledge/org/*` and
`/knowledge/admin/*` to manage sources. Search is PostgreSQL full-text
search. A vector index is added only when the golden set shows full-text
search misses answers it should find. The trade-off: full-text search matches
words, not meaning, so differently worded questions can miss; in exchange it
costs nothing, needs no vendor and its results are easy to explain.

### 4. How content gets in

A source is a URL list or a sitemap of public pages. The worker fetches them,
obeys `robots.txt`, records the licence and skips pages whose licence forbids
reuse. Nothing is copied from a private store. Removing a source deletes its
documents and passages. First sources: Barrels' own public help and docs, and
the owner's published public notes. An industry set comes second, chosen with
the owner.

### 5. Answers and models

Launch has no model: the answer is the matching passages with source and
date. Model-written answers come later behind a feature flag (ADR-0020), off
by default, and only reword retrieved passages; an answer without citations
is discarded and the passages are shown instead. The module calls the Barrels
AI gateway abstraction of the strategy, never a vendor's kit. The default
provider is a configuration value of that gateway; no vendor is fixed by this
record. Each organisation has a monthly spend cap; at the cap, answers fall
back to passages. Every model answer records model, prompt version, source
passages, outcome and cost. A paid service is switched on only after its
monthly cost is stated to the owner.

### 6. Evaluation

A golden question set with expected sources is the gate for every change to
retrieval, classification or prompts. Measures: citation rate (answers with a
correct source), refusal correctness (personal questions handed off, general
ones not refused) and answer found rate (questions whose expected source is
returned). A change that lowers any measure does not merge.

### 7. Privacy and law

Questions are processed in memory and not stored, with or without identity.
Kept: per answer, the date, organisation, classification outcome, passage
identifiers and, for model answers, the fields in section 5, for 90 days;
after that only daily totals. Rate limiting uses the existing short-lived
counters. No question text or personal data goes to Sentry or analytics
(ADR-0037). An organisation's knowledge belongs to it (ADR-0033); Barrels
sees anonymous totals unless the organisation opts in. This keeps Bishop
outside most duties of the Data Protection Act 2023, which the repository
builds to whether or not it has commenced.

### 8. Agent access

Later, a read-only tool server using the Model Context Protocol (MCP, a
standard way for AI tools to call a service) exposes the public knowledge
base. It uses the same search function, sources and rules as the user route.

### 9. Surfaces and off switches

One route and one set of rules sit behind two surfaces: a small ask box that
opens as a popup from a button in any app, and a full page in Bishop's own
app. The popup never covers a primary action, is reachable by keyboard and
follows the device's light or dark setting.

| Level | Who switches | Default | Remembered |
| --- | --- | --- | --- |
| Organisation | The business or department, for its own sites and staff screens | Off until it has approved knowledge | On the organisation |
| App | Barrels, by feature flag (ADR-0020) | Off until the app opts in | In the flag |
| Person | Anyone, in Account settings | On | On the account, across apps and devices; a signed-out visitor's dismiss is kept in that browser only |

Bishop shows only when all three allow it. Switched off means the button is
not rendered and no assistant code or request loads; hiding it is not
enough. The server refuses the route for a switched-off organisation or app,
so the switches hold without the front end. Tests: with any switch off, the
page contains no button, loads no assistant bundle and makes no knowledge
request, and the route answers as not available.

## Consequences

- Bishop is useful and testable before any money is spent on a model.
- With no stored questions, gaps are found from totals and the golden set,
  not from reading what people asked. Changing that needs an amendment.
- Full-text search may miss reworded questions until the vector index is
  justified by the measures.
- Slice 1 adds the tables to `docs/data-architecture.md` and
  `docs/security.md` "Data retention".
- Every app that shows the button must load it lazily behind the three
  checks, which the shared ask box owns so apps cannot get it wrong.
- **Deferred:** organisation-authored knowledge (needs the account model of
  #2732), agents that act, private sources.

### Slice order (#2739)

| # | Slice |
| --- | --- |
| 0 | This record |
| 1 | `knowledge` module; ingest one public source |
| 2 | Question route with no model; golden question set |
| 3 | Bishop page in the store, the popup ask box and the three off switches |
| 4 | Model-written answers behind the switch, with cap and record |
| 5 | Organisation knowledge |
| 6 | Read-only MCP tool server |
