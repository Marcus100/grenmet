# ADR-0074: Bishop: a sourced knowledge assistant and the knowledge base behind it

## Status

Accepted 5 December 2026 by the owner ("do what you want. follow best
practice"); the coordinator's decisions under that direction are recorded on
#2739 and each is reversible. Section 9 records the owner's later direction
the same day: Bishop is "basically a small popup or app people can use", and
it must be possible to disable it. Follows the direction of ADR-0014
(Proposed). Uses ADR-0020 (feature flags), ADR-0025 (route zones), ADR-0033
(data ownership) and ADR-0037 (monitoring vendors) and changes none of them.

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
  software kit directly. The model gateway is not present today and no
  hosted model is chosen; slice 4 builds the gateway.
- **Facts (high):** one account per person, organisations joined as roles,
  clients separate by default, and Barrels sees anonymous totals unless a
  client opts in (owner, 5 December 2026, #2732).
- **Facts (medium):** Grenada's Data Protection Act, No. 1 of 2023, is passed;
  its commencement order is unverified (`docs/grenada-ict-law.md`).
- **Interpretation (best practice):** an assistant that cites sources and
  refuses individual cases is safer and easier to test than one that writes
  freely; a fetched web page is untrusted input and can carry instructions
  aimed at a model (prompt injection).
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
| 1 | Classify before retrieval and before any model call, on every surface including search fields | One entry function classifies by fixed rules first; search and the model client are reachable only through it, for people and agents alike. A sentence that asks Bishop to decide, judge or explain one person's case gets the hand-off and never reaches a model. A sentence that only asks to look up records the person may already see is a "lookup" and goes to Find (section 9) | Personal questions in the golden set return the hand-off, with search and model stubs asserting zero calls; a case-deciding sentence typed into a search field returns the hand-off with zero model calls even when the organisation has opted in to the model filter |
| 2 | Every factual answer shows source and date, or says it cannot confirm | Response schema requires a source URL and retrieved date on every passage; no passages means the "cannot confirm" reply | Schema test; citation rate in the golden set |
| 3 | Nothing personal is kept from a question | The controls in section 7; no question text or identity column exists in the module's tables | Model test for the column list; log-capture and Sentry-event tests |
| 4 | Useful with no model | The model switch is off by default; the route works with no provider configured | The whole suite runs with the switch off |
| 5 | Organisations are separate | Every row carries an organisation; queries filter by the caller's organisation plus the public set; sharing is a recorded grant | Cross-organisation test: another organisation's passage is never returned |
| 6 | Public sources only at first | Ingestion accepts only public `https` pages and obeys robots rules; no file upload | Ingestion tests refuse private addresses, sign-in pages and disallowed paths |
| 7 | Ingested pages are untrusted input | Ingestion strips scripts, hidden text and HTML comments; passages reach a model as quoted data, never as instructions; the system prompt is fixed and versioned; the model has no tools and cannot act; every citation in an answer must match a passage actually retrieved, otherwise the passages are shown instead | Injection pages in the golden set: the answer follows no instruction from a page and cites only retrieved passages; stripping tests |

### 3. Where knowledge lives

A `knowledge` module with three tables: sources, documents and passages.
Each passage carries its source URL, retrieved date, licence and owner.
Barrels owns the rows of the public set. Search is PostgreSQL full-text
search. The public ask route returns public-set passages to anyone; it
returns an organisation's own passages only when the request carries that
organisation's public key, and never another organisation's.

| Route zone (ADR-0025) | Purpose | Slice |
| --- | --- | --- |
| `/knowledge/public/*` | Ask; the organisation is identified by the organisation-owned public key pattern of ADR-0025, or none for the public set | 2 |
| `/knowledge/admin/*` | Barrels staff manage sources; permission key `knowledge.sources.manage` | 1 |
| `/knowledge/org/*` | An organisation manages its own sources | 5 |

**Vector index trigger:** add pgvector when the answer found rate on a
reworded-question subset of at least 50 golden questions falls below 80%
with full-text search. These numbers are a starting threshold. Adding the
index is additive: full-text search stays. The trade-off until then:
full-text search matches words, not meaning, so reworded questions can miss;
in exchange it costs nothing, needs no vendor and is easy to explain.

### 4. How content gets in

A source is a URL list or a sitemap of public pages, fetched by the worker.
Nothing is copied from a private store. The first source is Barrels' own
public help and docs. Any other public source is added later as data
through the same ingestion, with its licence and owner recorded; this record
names no personal site or store.

| Concern | Rule |
| --- | --- |
| Licence | Recorded by whoever adds the source; unknown means deny |
| Robots | `robots.txt` checked on every crawl; pages now disallowed are removed |
| Re-crawl | On a schedule; a content hash skips unchanged pages; staleness is shown from the retrieved date |
| Fetching | Guarded against SSRF (server-side request forgery) by the rule in `docs/security.md`: the shared URL check plus a pinned, no-redirect request. Every URL is validated before any connection is made to it. The host is resolved once, the resolved address is checked against the blocked ranges (private, loopback, link-local, metadata) and the connection is made to that same checked address, so a name that resolves differently a moment later cannot slip through. Size limits; a polite rate; a named user agent |
| Redirects | Never followed. A redirect response is recorded; its target, if on the same source's allowed host, is queued as a new URL that goes through the full validation as its own pinned request. Each queued target carries its chain's hop count, with a limit of 3, and a URL already fetched in the same crawl run is not queued again, so redirect loops end. Otherwise the page is skipped and logged |
| Removal | Removing a source deletes its documents and passages; a takedown request removes the source |

### 5. Answers and models

Launch has no model: the answer is the matching passages with source and
date. Model-written answers come later behind a feature flag, off by
default, and only reword retrieved passages (invariant 7). The module calls
the Barrels AI gateway, never a vendor's kit; the gateway does not exist
yet and slice 4 builds it. The default provider is a configuration value of
the gateway; no vendor is fixed by this record.

| Control | Rule |
| --- | --- |
| Spend caps | A monthly cap per organisation, and a global monthly cap for signed-out visitors and the public set; at a cap, answers fall back to passages |
| Record | Every model answer records model, prompt version, source passages, outcome and cost |
| Provider | A no-retention setting at the provider is a condition of slice 4 |
| Cost | A paid service is switched on only after its monthly cost is stated to the owner |

### 6. Evaluation

A golden question set with expected sources gates every change to
retrieval, classification or prompts. It includes personal questions,
reworded questions and injection pages.

| Measure | Meaning |
| --- | --- |
| Citation rate | Answers with a correct source |
| Refusal correctness | Personal questions handed off; general ones not refused |
| Answer found rate | Questions whose expected source is returned |

Full-text search is deterministic, so its gate is exact: any drop fails.
Model answers vary, so slice 4 states a tolerance per measure and runs the
set in a named CI job (`knowledge-golden-set`).

### 7. Privacy and law

Questions are processed in memory and not stored, with or without identity.

| Where a question could leak | Control |
| --- | --- |
| Access and edge logs | The question travels in the POST body, never the URL |
| Sentry and analytics | The request body is excluded from Sentry capture; no question text in either (ADR-0037) |
| Rate limiting | Counters hold an IP or user key only briefly |
| Model provider | The question goes to the provider when a model is used; no-retention is required (section 5) |
| Our tables | Per answer: date, organisation, classification outcome, passage identifiers and the model record, for 90 days; then daily totals only |

An organisation's knowledge belongs to it (ADR-0033); Barrels sees anonymous
totals unless the organisation opts in. The design keeps personal data out
of the assistant so the Data Protection Act's duties are easier to meet;
legal review is #934.

### 8. Agent access

Later, a read-only tool server using the Model Context Protocol (MCP, a
standard way for AI tools to call a service) exposes the public knowledge
base. It calls the same classifying entry function as the user route, so
every invariant holds for agents too.

### 9. Surfaces and off switches

One route and one set of rules sit behind three surfaces. The popup never
covers a primary action, is reachable by keyboard and follows the device's
light or dark setting.

| Surface | What it is |
| --- | --- |
| Popup | A small ask box opened from a button in any app |
| Page | A full page in Bishop's own app |
| Search field | Any app's search box, showing two kinds of result: "Find" (the app's own records) and "Answers" (the knowledge base, with source and date) |

**Search (owner, 5 December 2026: "I want intelligent search").** Find is a
normal query on the app's data under the person's own permissions. Without
a model it is never sent to a model and not stored, so invariant 1 holds
for Find without a model. Each app registers the record types, fields,
operators and value types Bishop may search and the permission that guards
them; nothing is reachable by default. Find calls a search function in each
app's own module instead of querying other modules' tables, to keep module
boundaries. It is intelligent without a model first: typo tolerance, word
stems, per-app synonyms and results as you type, on PostgreSQL full-text
and trigram search. With Bishop off, the field falls back to the app's
plain search.

**Model filter (later, behind the slice 4 switch).** A model turns a
sentence into a filter over fields the person may already query.
Classification runs first here too (invariant 1): a case-deciding sentence
gets the hand-off, and only a lookup may reach the model filter. A lookup
on a staff screen will often contain a person's name, so this path sends
personal data to the provider; the rules below bound it.

| Concern | Rule |
| --- | --- |
| Classification | Runs before the model filter; a sentence that asks to decide, judge or explain one person's case gets the hand-off and never reaches a model |
| Opt-in | Lookups use the model filter only where the organisation has opted in; off until then |
| What is sent | Only the sentence and the registered field list, never rows, to a no-retention provider |
| Output | Structured output only, never SQL |
| Validation | The server checks the output against the app's registered fields, operators and value types and rejects anything else |
| Execution | The validated filter runs through the same Find query, where the server applies the organisation scope and the person's permissions, so the model's output can only narrow results, never widen them |
| Logs | The POST-body and Sentry rules of section 7 apply to search queries too |
| Tests | A crafted sentence that names an unregistered field, another organisation, or an "or" meant to widen results returns a refusal or nothing extra; a case-deciding sentence in a search field returns the hand-off with zero model calls even when the organisation has opted in |

| Level | Who switches | Default | Enforced |
| --- | --- | --- | --- |
| Organisation | The business or department, for its own sites and staff screens | Off until it has approved knowledge | On the server: the route refuses a switched-off organisation |
| App | Barrels, one feature flag per app (ADR-0020 audiences do not include apps) | Off until the app opts in | In the front end; a product switch, not a security boundary |
| Person | Anyone, in Account settings | On | Remembered on the account across apps and devices; a signed-out visitor's dismiss is kept in that browser only |

Bishop shows only when all three allow it. Switched off means the button is
not rendered and no assistant code or request loads. Tests: with any switch
off, the page contains no button, loads no assistant bundle and makes no
knowledge request.

### What this touches

- Permission keys in `src/auth/permissions.py`.
- An organisation-level switch and a person-level switch in Account settings.
- Feature-flag keys: one per app, and the model switch.
- A shared ask-box and search-field package, and each app's search registration.
- `openapi.json` and the generated client.
- `docs/data-architecture.md` and `docs/security.md` "Data retention" (slice 1).

## Consequences

- Bishop is useful and testable before any money is spent on a model.
- With no stored questions, gaps are found from totals and the golden set,
  not from reading what people asked. Changing that needs an amendment.
- Full-text search may miss reworded questions until the trigger is met.
- Apps load the button lazily behind the three checks, which the shared ask
  box owns so apps cannot get it wrong.
- **Deferred:** organisation-authored knowledge (needs the account model of
  #2732), agents that act, private sources.

### Slice order (#2739)

| # | Slice |
| --- | --- |
| 0 | This record |
| 1 | `knowledge` module with public-set and admin routes; ingest one public source |
| 2 | Question route with no model; golden question set |
| 3 | Bishop page in the store, the popup ask box and the three off switches |
| 3b | Search adapter: a shared search field and each app's registration of searchable record types |
| 4 | Model gateway and model-written answers behind the switch, with caps and record |
| 5 | Organisation knowledge and `/knowledge/org/*` |
| 6 | Read-only MCP tool server |
