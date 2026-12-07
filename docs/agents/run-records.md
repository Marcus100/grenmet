# Agent run records

**Status:** Active reference  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-10-20

Every agent run, from Claude Code or Codex, leaves one structured comment so the
factory can be measured instead of guessed at. `scripts/agents/run-record.mjs`
builds and validates the comment; `scripts/agents/run-report.mjs` reads them.

## Four kinds of record

| Kind | Posted by | When | Key fields |
| --- | --- | --- | --- |
| `run` | the agent | at the end of every task | `agent`, `model`, `task`, `outcome`, `verify`, `retries`, `wall_minutes`, `tier`, `friction`; optional `pr`, `benchmark`, `session`, `effort`, `input_tokens`, `output_tokens`, `total_tokens` |
| `review` | you | when you merge or close an agent PR | `pr`, `accepted`, `review_minutes` |
| `pr` | `land-flow.mjs`, after the merge | `pr`, `head`, `ci_rounds`, `review_rounds`, `wall_seconds`, `browser_check`; optional `roles` (role, model, effort, tokens) |
| `usage` | you | once a week | `agent`, `week` (like `2026-W42`), `percent` of the plan allowance used |

`outcome` is `success`, `flawed` (shipped but needed rework or left gaps), `blocked`
(missing credential, service or decision, or a merge the agent could not make) or
`manual` (deliberately left for a human, owner-merge included).
`verify` is the result of `pnpm verify:changed`: `pass`, `fail` or `skipped`.
`tier` comes from `node scripts/guardrails/risk-tier.mjs --base origin/dev`.
`retries` counts repair attempts after the first try. Use `friction: none` when
there was nothing to report.

**A PR that did not merge is never `success`.** When a run ends with its `pr`
still open — owner-merge, a draft it could not clear, a refused merge command, a
check it could not fix — the record carries `blocked`, or `manual` for
owner-merge, and names the blocker verbatim in `friction`. The run also sends the
owner the phone alert marked `not merged`
([workflow.md](workflow.md) → Merging into dev). Two routine PRs went green and
then sat open and unmergeable for seven and a half hours because every signal a
run emits assumed the merge had happened (#1990); the outcome field is where that
shows from now on.

## Posting a record

```bash
node scripts/agents/run-record.mjs --kind run --agent claude --model claude-sonnet-5-5 \
  --task "#366" --outcome success --verify pass --retries 0 --wall-minutes 12 \
  --tier standard --pr 371 --post 366
```

Add `--from-session latest` (the newest local transcript for this directory) or
`--from-session <session id>` to fill `agent`, `model`, `wall_minutes`, `session`,
`input_tokens`, `output_tokens` and `total_tokens` from the transcript
(`scripts/agents/sessions.mjs`); flags you pass still win. Cloud sandboxes have
no local transcript, so routines there pass the fields by hand.

Without `--post <number>` the comment body is printed instead, so it can be
reviewed or piped. A review and a weekly usage record look like this:

```bash
node scripts/agents/run-record.mjs --kind review --pr 371 --accepted true --review-minutes 6 --post 371
node scripts/agents/run-record.mjs --kind usage --agent codex --week 2026-W42 --percent 35 --post 1
```

Never put secrets, client data or issue text in a record: it is a public comment.

## The PR record and the weekly report

After a successful merge `scripts/agents/land-flow.mjs` posts one `pr` record on
the PR (or updates the one it already posted): head, CI rounds, review rounds,
wall time, and `browser_check` (yes when the UI smoke comment from CI exists and
ran). Pass `--tokens-file <json>` to add tokens and model per role; the
orchestrator writes it, as a list or an object keyed by role:

```json
{ "builder": { "model": "claude-sonnet-5-5", "effort": "high", "total_tokens": 120000 } }
```

No file, or an invalid one, means "not recorded": the field is left out, never
zero. `node scripts/agents/factory-week.mjs [--since YYYY-MM-DD] [--write]`
reads merged PRs' records and reverts and prints merged PRs, tokens per merged
PR (and how many had none), first-pass review rate, CI rounds, revert rate and
browser-check share; `--write` saves it to `docs/agents/factory-reports/<week>.md`.
`browser_check` is `true` only when the UI smoke run's head is the merged head, `false` when there is no smoke run, and `"unknown"` when it cannot be tied to the head. Review rounds and run records count only `--trust <login,...>` authors (default: the repository owner and the signed-in `gh` account); the report prints how many records were skipped. Reverts match a merged PR by its own number, exact title or merge commit, so the revert rate is a floor. `scripts/agents/` is
owner-merge.

## Reading the numbers

```bash
node scripts/agents/run-report.mjs                    # everything, read through gh
node scripts/agents/run-report.mjs --only benchmark   # only benchmark runs
node scripts/agents/run-report.mjs --only live        # only real work
node scripts/agents/run-report.mjs --file records.json
```

The report shows runs, success rate, first-pass rate (checks pass with no retry),
accepted-PR rate, mean retries and wall time, review minutes, and plan usage,
split by agent, model and risk tier. A PR counts as accepted when your review
record says so, otherwise when it merged; open PRs are left out of the rate.

Dollar cost is not measured because runs use plan allowances, so compare agents
on accepted-PR rate, first-pass rate, retries, review minutes, plan usage and
token counts. Attended work rarely has a run record; `pnpm agents:flow` measures
it from git and the local transcripts instead (see [factory.md](factory.md)).
