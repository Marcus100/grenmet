# Agent workflow rules

**Status:** Active reference  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-01 (staging PR rule; no phone-alert fallback yet)

Detail behind the short rules in the root `AGENTS.md`. Read the matching section
before parallel work, integrating or pushing, a cross-layer change, or editing
agent instructions. Nothing here relaxes a root rule.

## Parallel agents and worktrees

- Several agents often run at once: give each its own git worktree and branch
  (Claude: `claude --worktree <topic>`, which creates `.claude/worktrees/<topic>`
  from the current `dev` HEAD; Codex: its worktree mode).
- After `land.mjs <n> --merge` reports MERGED, the PR's worktree and local branch are removed automatically when safe (clean, no stash, no `.env` or credential files, no open PR, no process in it); `node scripts/agents/worktree-clean.mjs --merged [--apply]` sweeps older ones (skill `worktree-cleanup`).
- A new worktree needs `pnpm install --frozen-lockfile`; API work also needs
  `uv sync --frozen --package fast-back --package gms-ingest`, and web
  type-checks need `pnpm turbo run build --filter=@barrelsgd/api-client`.
- Every host worktree installs from pnpm's one user store
  (`~/.local/share/pnpm/store`) and hard-links its
  own `node_modules` into it, so a new worktree's install adds little disk.
  "Respect the package-store setting" means exactly this: no `storeDir`,
  pnpm's user store. The shared store is safe across different lockfiles
  (files are addressed by content and integrity-checked), but `node_modules`
  files are hard links into it, so editing one in place changes it in every
  worktree. Never edit files under `node_modules`: use pnpm's patch command and
  `patchedDependencies`. Do not prune the store casually (another worktree may
  still need a package). Never share one `node_modules` between worktrees.
  A worktree installed before 1 Dec 2026 still has its own `.pnpm-store`; its
  next `pnpm install` relinks `node_modules` to the shared store with no
  prompt, after which the old `.pnpm-store` is unused and the worktree cleanup
  (`docs/agents/worktree-cleanup.md`) may remove it.
- A worktree has no gitignored API `.env.local` (only the main checkout does), so API
  tests fail at import with a `Settings` validation error. Prefix API commands with
  `scripts/agents/api-env.sh` (local-development placeholders; values already in
  your environment win; it never writes an env file), for example
  `scripts/agents/api-env.sh uv run --frozen --package fast-back pytest tests/hr -q`.
- **Pre-push and Stop hooks (moved from the root `AGENTS.md`, #2765):** the
  pre-push hook only lints the files you push; `PRE_PUSH_FULL=1` runs the full
  local check suite. GitHub CI runs the full lint, type check, tests and image
  builds on every pull request. A Stop hook asks once if changes are neither
  pushed nor verified.
- **Local API test selection:** `pnpm verify:changed` runs only the pytest folders
  of the API domains the diff touches (`src/<domain>` maps to `tests/<domain>`).
  `src/auth` and `src/main.py` (shared by every request) run the full suite, and a
  domain with no tests of its own does too. CI runs the full API suite for any code
  change and skips it only for docs-only diffs (see Job scope in `docs/testing.md`).
  Use `pnpm verify:changed --full` before a risky merge. The rules are in
  `scripts/verification/README.md`.
- If a worktree shows ` T .agents/skills`, that worktree was created by a tool that
  cannot make symlinks (`git worktree add` run inside WSL makes it correctly).
  Run `git restore .agents/skills` there instead of staging or committing the
  typechange; `git rebase` refuses to start while it is dirty.
- Commit in the worktree, validate, push the task branch and open a PR into
  `dev`; the agent merges it once CI is green on its head and a fresh-context
  review has no open blocking finding (`AGENTS.md` → Git, parallel agents and
  handoff). Never push `dev`. Dev servers stay on the host in the main checkout.
- Never hand-merge `openapi.json` or `packages/api-client/src/gen/`: take either
  side and regenerate (openapi command in `AGENTS.md` → `pnpm generate:api-client`
  → `pnpm check:drift`). `node scripts/agents/merge-dev.mjs` does it: it merges
  `origin/dev` (no rebase), and when only generated files conflict (`openapi.json`,
  `packages/api-client/src/gen/`, `docs/api/routes.md`, `docs/env-reference.md`)
  takes dev's side, runs the generators and commits the merge. A conflict in any
  hand-written file leaves the merge in progress and exits 1 with the file list;
  two Alembic heads are printed with the file to re-parent (never auto-edited).
- **The migration chain moves under you.** When your branch adds an Alembic
  revision, read `alembic heads` immediately before pushing rather than trusting
  the revision you were told, and expect to re-point `down_revision` and bump the
  head-pinning tests after any other branch lands. Three branches were sent back
  in one day for this on 27 November 2026, one of them leaving two heads so the
  merge could not be created at all. Those tests exist to catch exactly this, so
  bumping them is the intended response, not a workaround.
- **Shared stashes:** git stashes are shared across worktrees. Record and apply
  the exact stash SHA; never use an implicit latest stash during parallel work.
- **Worktree cleanup:** a clean worktree may still back another live session.
  Confirm session ownership and preserve ignored local files before removal;
  keep uncertain worktrees and never remove another session's working directory.

## Git and GitHub workflow

**Attended sessions** (a person is directing the agent):

- Finish the task on its branch and integrate current `origin/dev`; run
  `pnpm fix:changed`, `pnpm type-check`, affected tests, staged guardrails and
  the blast-radius review. Then push the task branch and open a PR into `dev`
  (`node scripts/agents/pr-open.mjs --title <t> --body-file <recap>`, never a
  bare `gh pr create`: it sets the computed `risk:*` label, `Author:` and the
  footer, and refuses an empty test plan; `--update <num>` re-labels after dev
  moves) with the `/commit` step 7 recap as its body. The
  agent merges its own PR into `dev` once CI is green on the PR head and a
  fresh-context review has no open blocking finding
  (`gh pr merge <num> --repo barrels-grenada/grenmet --merge --match-head-commit <full head sha>`); agents never push
  `dev`. Before merging, run `gh pr checks <num> --watch --fail-fast` until it
  exits 0 on that head, and leave the fresh-context review as a PR comment that
  names the reviewer. A `risk:high` PR also gets a `security-reviewer` pass with
  no open finding first; a review by the other model family is advisory and
  never gates the merge ([Cross-family review](#cross-family-review-for-riskhigh)). Unattended routines do the same from their own branch.
  A PR that changes an agent-rules or enforcement file follows [Merging into dev](#merging-into-dev)
  below. If `origin/dev` advances, integrate it and revalidate only when it
  conflicts, touches files the PR also changes, or changes a generated contract
  (`openapi.json`, `packages/api-client/src/gen/`, migrations); see the next item.
- Keep CI load low: every push to a PR starts a full round (about 60 jobs), and
  the account runs 40 jobs at once, so extra pushes make every agent wait.
  - Push when the change is ready, not after each commit: run the targeted tests
    and lint locally first, and batch review fixes into one push.
  - Do not push "update with dev" merges only to be current. The `dev` run after
    the merge checks the combination.
  - Land PRs that touch the same generated files one at a time.
  - Do not re-run a failed check before reading its log; `auto-rerun.yml`
    already retries infrastructure failures once.
  - Never watch CI from a background shell on the shared machine: it holds the
    heavy slot. Check with a short `gh pr checks <num>` instead.
  - A test that fails at random goes on the quarantine list with an issue
    (`docs/testing.md`, Flaky tests), not into a re-run loop.
- With `CI_PATH_SELECTION=on` (or a docs-only diff under the default `shadow`), a skipped job on a `dev` PR is intended when the
  path map did not select it (`scripts/ci/select-checks.mjs`); the `ci:full` label runs every check.
- Promotion to staging is automatic (owner, 2-3 Dec 2026): `promote-staging.yml`
  opens and merges the `dev → staging` PR at the daily cuts, 09:00 and 17:00
  Grenada, with `PROMOTE_STAGING_ENABLED=true` (see
  `docs/operations/staging-promotion-automation.md`; `PROMOTE_STAGING_HOLD`
  pauses it). Production follows nightly from 21:00 with the owner's approval,
  and automatic rollback is on. While the automation is on, agents never open,
  update or merge the staging PR by hand and do not arm auto-merge; they keep
  landing work on `dev`. Sprints stay weekly (`docs/scrum.md`); releases are
  daily. GitHub merges only after the staging ruleset's
  required checks pass; `CI Success` and `Build Web Apps` aggregate every API and
  web job. The recap flags each contract migration in the promotion diff as
  `⚠ deletes or renames data` (`docs/api/development.md`).
- Monitor the staging deployment and report actionable failures or readiness for
  acceptance. Reuse an open promotion PR. Production (`staging → main`), releases
  and deploys need separate explicit authorization. Do not promote unrelated or
  unfinished work.

**Unattended routines** follow [routines.md](routines.md): they push only
their own `agent/<n>-<slug>` branch, open a PR to `dev`, and never push `dev`,
`staging` or `main`. They merge reviewed PRs into dev under the same checks as
attended sessions, the agent-rules and enforcement-file rules included.

### Merging into dev

The owner's decision of 21 Nov 2026: agents (Claude Code and Codex) automate
the whole process through the merge into `dev`. Staging promotion is automatic
(daily cuts, 3 Dec 2026); the owner approves the nightly production release and
keeps `main`, releases, production, secrets, money and deletions.

Every PR, in this order:

0. The PR is **not a draft**. A repository or account default can open it as
   one, and a draft can never merge (`gh pr merge` fails with `Pull Request is
   still a draft`), so run `gh pr ready <num>` right after `gh pr create`:
   `gh pr create` has no `--ready` flag on the pinned `gh`, and `gh pr ready`
   exits 0 on a PR that is already ready. A cloud sandbox cannot clear the flag
   — `gh pr` is blocked there and REST cannot unset `draft` — so read
   `gh api repos/barrels-grenada/grenmet/pulls/<num> --jq .draft` and, when it is
   `true`, stop and report it under step 5 rather than retrying.
1. CI is green on the PR head.
2. A fresh-context review of that head has no open blocking finding, posted as
   a PR comment in the record format under [Review layers](#review-layers)
   (`Reviewer:`, `Head:` and `Verdict:` lines). A `risk:high` PR also has a
   clean `security-reviewer` pass, named in the PR body. A cross-family
   review is advisory since 3 Dec 2026 and never gates the merge (below).
3. Run `node scripts/agents/review-gate.mjs <num>` ([Review layers](#review-layers))
   and continue only on exit 0, with one exception: its `risk:high`
   cross-family failure is informational ONLY when the missing cross-family record is the sole gate failure, CI is green on the head, and the PR body has `Security review: no open findings (<reviewer>, <full head sha>)` for this exact head; any other gate failure blocks the merge (the script patch is with the owner). Merge, pinned to the reviewed head:
   `gh pr merge <num> --repo barrels-grenada/grenmet --merge --match-head-commit <full head sha>`. In a cloud session
   `gh pr` is blocked, so use the REST form, which the hook checks the same way:
   `gh api -X PUT repos/barrels-grenada/grenmet/pulls/<num>/merge -f sha=<full head sha> -f merge_method=merge`.
   The other REST forms are in [tool-usage.md](tool-usage.md) → Cloud sessions.
4. Send the owner a phone alert: the PR number, title and link.
5. **If the PR did not merge, say so just as loudly.** Owner-merge, a draft you
   could not clear, a refused or failed merge command, a check you cannot fix:
   send the same phone alert marked `not merged`, quote the blocker verbatim,
   set the run's outcome to `blocked` or `manual` with that reason
   ([run-records.md](run-records.md)) and name the open PR in the recap. Two
   routine PRs went green within minutes on 27 November and sat open and
   unmergeable for seven and a half hours because nothing reported a problem
   (#1990). A run never ends leaving an open PR nobody was told about.

`node scripts/agents/land.mjs <num> --gate` reads steps 0 to 3 for one PR: a verdict (`READY`, `WAIT`, `BLOCKED`, `OWNER-MERGE`) from the head, CI and the `Security review:` line, then the review gate's result on a `Gate:` line. `--merge` runs that gate itself and merges, pinned to the head, only when the verdict is `READY` and the gate passes or fails solely on the two exceptions this page states (the advisory cross-family record; agent-rules files reported as exit 3). `node scripts/agents/attest.mjs <num> --reviewer <name> --reviewed-head <sha>` writes the `Security review:` line for a reviewed head (skills `land` and `attest`). After a merge of dev moved the head (#3142), `attest.mjs <num> --reviewer <name> --carry-from <reviewed sha>` carries the clean review record(s) and the line to the live head, but only when every commit after the reviewed head is a two-parent merge from `origin/dev` and the verbatim patch-id of the PR's own diff is identical, each merge equals a clean re-merge of its parents with one merge base at both heads; it refuses otherwise (run it in a clone with both heads and `origin/dev`).

`node scripts/agents/land-flow.mjs <num> [--dry-run]` runs the whole routine in code, one `[step]` status line each and no model calls: bounded foreground CI wait, failing job and test lines only, bot comments and CodeQL alerts for the head, the `land.mjs` verdict and gate, the pinned merge, the dev run of the merge commit, worktree cleanup (linked worktree, empty `git status`) and a `LAND-SUMMARY` line for the run record. CI repair is capped at two rounds: a failed head is marked once on the PR (`<!-- land-flow:ci-failed head=<sha> -->`), and a third failed head prints "stop and report" (exit 7); do not retry it.

**Merge queue on dev (#3268).** Once the owner applies the `merge_queue` rule from `infra/github/rulesets.json`, the pinned `gh pr merge <num> --merge --match-head-commit <sha>` of step 3 enqueues the PR instead of merging it (`gh` needs no `--auto` or `--admin`, and the hook already allows exactly that shape). GitHub then tests the queued PRs together on a `gh-readonly-queue/dev/...` branch: `ci-web`, `ci-api` and `ci-api-client` run on the `merge_group` event (image and suite selection in the same `affected` mode as a dev push, from the group's `base_sha..head_sha`, with whole-repo type check and tests rather than `--affected`; the PR-only guardrail steps are replaced by one range check; merge groups read the Turbo cache but never write it), and the PR merges only when that group is green. `land.mjs --merge` waits up to 9 minutes for `MERGED`; if the PR is still queued it prints `QUEUED ...` and exits 4 (`land-flow.mjs` stops there: no run record or dev wait). Run `land.mjs <num>` without `--merge` later: it prints `MERGED <time>` or `QUEUED`, and `--merge` on a queued PR never issues the merge command again, and if the queued checks failed and the PR left the queue it prints `NOT MERGED ...` (exit 5): read the queue run, fix, and enqueue again. The cloud REST form (`PUT .../merge`) may be refused by a required queue; use `gh pr merge` there until the hook and tool-usage.md say otherwise.

A PR that changes a covered web app is refused unless the CI bot's UI smoke comment says `passed`, lists every changed covered app with 0 failing, and links a run that is the `e2e.yml` workflow on the PR head, concluded `success`, with a successful `UI smoke - run` step (`[ui]` step; an edited comment is refused). Which apps count as covered is read from `origin/dev`'s `scripts/ci/ui-smoke/plan.mjs`, never from the PR. `--no-ui-check "<reason>"` overrides it: warning, a PR comment with the reason posted before the merge, and `ui_check_skipped` in `LAND-SUMMARY`. Uncovered apps, `apps/pwa` and `packages/ui` never block: they print `[ui] not covered: <apps>` and record `ui_check="not-covered:<apps>"`, so the weekly report counts unchecked UI work. A covered app's routes that redirected to sign-in are recorded as `ui_not_rendered="<apps>"`, not blocked (the smoke is signed out, so most gated pages would otherwise make the PR unmergeable).

### Review layers

Each layer checks something the others miss, and every result lives on GitHub,
pinned to the PR head:

- **CI:** the facts. Required checks, `CI Success` and `Build Web Apps` green.
- **CodeRabbit:** line-level coverage on every push. It must have reviewed the
  head: its review of that commit, or its `CodeRabbit` check finished with
  success. After about five reviews it pauses and marks new heads "Review
  paused" (skipped). The gate then fails, and so it does when nothing from
  CodeRabbit is on the head once `CI Success` has finished: comment
  `@coderabbitai review` on the PR, wait about a minute, and run the gate
  again (if CodeRabbit is unavailable, the owner can set it off; see below).
  Every
  Major or Critical finding, inline or in a review body (outside-diff,
  additional comments, architecture findings), is answered before the merge.
  Minor and Trivial findings are advisory.
- **Claude `code-reviewer`:** intent, scope and tests.
- **Claude `security-reviewer`:** abuse; required for `risk:high`, as the
  `Security review:` body line for the head.
- **Cross-family reviewer:** the family that did **not** write the PR: Codex
  for a Claude-authored PR, Claude for a Codex-authored one; a second opinion
  at high reasoning effort that reads every changed file in full. **Advisory
  since 3 Dec 2026** (owner: it may review but never blocks a merge); read its
  findings and verify any "blocking" claim, but never hold a merge for it. Every
  PR body should say who wrote it, alone on its line: `Author: claude` or
  `Author: codex` (a `codex/` branch also counts as Codex). A review on the head by the Codex GitHub app
  (`chatgpt-codex-connector[bot]`, not connected yet: #2119) counts when it is APPROVED
  or ends with a clean `Verdict:`; one that requests changes always blocks.

A reviewer's claim that something is blocking is verified against the code
before acting on it. The review records are attestations written from the
author's own GitHub account (agents share one account), not independent proof:
the independent signals are CI, CodeRabbit and the owner.

**Review record format.** One PR comment per reviewer, posted by a repository
member (author association OWNER, MEMBER or COLLABORATOR; anyone else's
comments are ignored), each line on its own:

```text
**Fresh-context review**            (or **Cross-family review: <reviewer>**)
Reviewer: code-reviewer             (a *-reviewer role, codex or claude)
Head: <full 40-character head sha>
...findings...
Verdict: no blocking findings
```

A clean verdict is exactly one of no blocking findings, no open findings,
clean, approve(d), pass or LGTM, optionally followed by `(head <40-hex>)` or
`(<40-hex>)` naming the reviewed head; anything added ("no blocking findings,
but ...") or another head's sha blocks. The gate
ignores HTML comments, takes the latest record per reviewer for the head and
its last `Verdict:` line, so a later record from one reviewer never overrides
another's blocking verdict. A member's GitHub review that still requests
changes also blocks. A new push changes the head: post new records.

**Answering CodeRabbit.** The safety hook refuses agent writes to
`pulls/<num>/comments/<id>/replies`, so agents answer in a PR comment
(`gh pr comment <num> --body-file <file>`), one line per finding, keyed by the
inline comment id (also for a finding CodeRabbit posted as a reply in a
thread), a body finding's `path:lines`, or the `architecture:<review id>:<n>`
key the gate prints:

```text
CodeRabbit 4734888930: Fixed in <sha>
CodeRabbit packages/ui/src/lib/sentry-privacy.ts:96-105: Not applicable: <reason>
CodeRabbit architecture:6116421233:1: Won't fix: <reason>
```

`Fixed in <sha>` counts only for a PR commit dated at or after the finding that
changed the finding's file. When the fix is in another file (a test, a caller),
name it: `Fixed in <sha> (<path>)`, and the commit must have changed that file. A member's reply in the finding's own thread counts
the same way, for that root finding only. A finding that escalates (Minor, then
Major at the same place) needs a new answer. Being outdated answers nothing.
A CodeRabbit review body whose section counts or Major/Critical labels do not
match what the gate read fails as `unparsed CodeRabbit body`: read every finding
in it, then answer the whole body with `CodeRabbit review <review id>: ...`
(same three answer forms), and file the new format as friction.

**The gate.** Before any merge, run `node scripts/agents/review-gate.mjs <num>`
(`pnpm agents:review-gate <num>`) and merge only on exit 0, with the command it
prints. It reads GitHub over REST only and changes nothing. Exit 1 lists each
FAIL, or WAIT while CI or CodeRabbit is still running (wait, do not fix);
exit 3 (`OWNER-MERGE`) means enforcement files changed, so stop and hand the PR
to the owner (the script still reports agent-rules files as exit 3 until it is
updated: for those, check every gate line yourself and merge only when all pass: CI green on the head, the `Security review` line for this exact head, and each other line the gate prints (the risk label, the review records, every CodeRabbit Major or Critical answered, the commit trailers); any FAIL or WAIT blocks the merge); exit 2 means bad arguments or a gate that could
not tell how it was run. Text inside HTML comments never counts, in the PR body
(`Security review:`, `Author:`), review records or answers. It also fails a fork PR, an already merged PR, a
`risk:*` label below `risk-tier.mjs`, and `Co-Authored-By` trailers. It
resolves the base branch to one sha and reads both policy files there: the
required check names from `infra/github/rulesets.json`, matched by name, not by
the app that reported them, and `scripts/agents/review-gate.json`. When the CodeRabbit trial
ends, the owner sets `"coderabbit": "off"` in `scripts/agents/review-gate.json`
on `dev`; the gate then prints SKIP for the head review but still requires
answers to any findings already posted.

### Cross-family review for risk:high

**Advisory since 3 Dec 2026.** The owner's decision: a Codex review may run and
its findings are read, but it never blocks a merge and no merge waits for it.
The hook no longer asks for a `Codex review:` line. The security-reviewer pass
(the `Security review:` line) stays required for `risk:high` and for agent-rules
PRs. `scripts/agents/review-gate.mjs` still reports a missing cross-family
record as a failure; until the script is updated that failure is
informational ONLY when the missing cross-family record is the sole gate failure, CI is green on the head, and the PR body has `Security review: no open findings (<reviewer>, <full head sha>)` for this exact head; any other gate failure blocks the merge. The text below is the 28 Nov rule, kept for the reasoning.

Owner decision, 28 Nov 2026. Two reviewers from the same model family share
most of their blind spots, and the author's family shares them too. On 28 Nov a
Codex review of a Claude-written guard test (#2057) found a blocking gap that
the Claude author had missed. So a PR that `scripts/guardrails/risk-tier.mjs`
labels `risk:high` (auth, permissions, payments, migrations, CI/CD,
infrastructure, containers, dependencies, toolchain, agent hooks) also needs a
review by the **other** family on its head: Codex reviews a Claude-authored PR,
Claude reviews a Codex-authored PR.

**This review does not change the enforcement lane.** A PR that touches an enforcement file stays
owner-merge whatever any review says; an agent does not write a
`Codex review:` line from a CLI review.

- **Claude author, Codex reviewer.** The Codex GitHub connector is not
  connected (see the agent-rules lane below), so run the local CLI from an
  attended WSL session:

  ```bash
  node scripts/agents/codex-pr-review.mjs <num>            # the PR head
  node scripts/agents/codex-pr-review.mjs <num> --merged   # a merged PR's merge commit
  ```

  It refuses to run without the `codex` CLI. The PR is untrusted code, so it
  is never checked out (a checkout would run hooks the PR adds under
  `.husky/_`). Its regular files are written from `git ls-tree` and
  `git cat-file --batch` into a private temp directory: no `.git`, no
  symlinks or submodules, and no `.gitattributes` processing, so
  `export-ignore` cannot hide a file and `export-subst` cannot rewrite one.
  Every `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`, `.codex/` and
  `.agents/` comes from the base branch (with `--merged`, the merge commit's
  first parent), never from the PR. The diff is
  computed between commits: the head against its merge-base, or with
  `--merged`, the merge commit against its first parent. Codex's own
  read-only sandbox still lets it read any host file, so the script runs it
  inside bubblewrap (`bwrap`). Codex sees `/usr`, a few `/etc` files, its
  toolchain, the copy (read-only) and the temp directory, and nothing else of
  the home directory. Its `CODEX_HOME` is a copy of `auth.json` alone and its
  `HOME` an empty directory, and its environment is an allow-list (no `GH_*`,
  token or key variables). The copied `auth.json` is still readable inside
  the sandbox, so after Codex exits the script redacts every token from it
  out of the saved output. If a token appears in the reply, the script prints
  a warning instead of the review and exits 2; then treat the login as
  exposed. It also refuses to run when it cannot find a token in the login
  to redact. Redaction matches exact token strings only: an encoded or split
  token is not caught. The real mitigation is a dedicated low-privilege Codex
  login for reviews. A directory kept with `--keep`, including after a
  fail-closed run, contains the copied login (`codex-home/auth.json`):
  delete it when you are done. Network: only the Codex process itself talks to the API.
  The model's shell commands run in Codex's own read-only sandbox, which has
  no network. This was verified on 1 Dec with `codex sandbox -P :read-only`
  inside this sandbox: DNS failed (`curl` exit 6) and opening a socket
  failed with `EPERM`. The model-run check through `codex exec` is still
  open, because the plan's usage limit blocked it; repeat it when usage
  allows. Without a working `bwrap` the
  script refuses;
  `--unconfined` overrides that knowingly, and the header then says
  UNCONFINED. The verdict is the exact last non-empty line of Codex's final
  message, `Verdict: no blocking findings (<sha>)` or
  `Verdict: blocking findings (<sha>)`. Anything else, such as quoting,
  formatting, another sha or text after it, is no verdict (exit 3). Exit 0
  clean, 1 blocking. The script deletes the temp directory unless `--keep` is
  given, and posts nothing to GitHub. **Exit 0 is advisory evidence for the
  author, not a merge gate**: the merge rules above still decide. The output
  can quote what the PR contains, secrets included: scan it for secrets
  before quoting any of it in the PR comment.
  **Model and effort.** Codex reviews use `gpt-6-sol` at high reasoning
  effort (owner, 1 Dec 2026; `gpt-6-astra` hit the plan's usage limit): the
  script defaults to it with `model_reasoning_effort=high`, takes `--model` or
  `CODEX_REVIEW_MODEL` to override, and names both in its output header. High
  effort is required: on 30 Nov a medium-effort review covered a 4,600-line
  diff with 11 commands. If the plan's usage limit is hit, rerun with
  `--model gpt-6-luna` (or `CODEX_REVIEW_MODEL=gpt-6-luna`), still at high
  effort, and say so in the review comment. `pnpm agents:codex-review` is a
  different tool: it reviews the current branch in an isolated sandbox and
  keeps a local receipt ([roles.md](roles.md)).
- **Codex author, Claude reviewer.** A fresh-context Claude session or
  subagent given `.claude/agents/code-reviewer.md` and the diff, with the same
  untrusted-data instruction.
- Post a PR comment in the record format under [Review layers](#review-layers)
  (`**Cross-family review: <reviewer>**` naming the family that reviewed, `Reviewer:`, `Head:`, findings, then
  `Verdict:`), and name the model and reasoning effort among the findings. The author agent writes it after reading the
  output. Never paste the raw output: the repository is public. A new push
  changes the head, so review it again.
- A session without the other family's tool (cloud sessions and routines have
  no `codex` CLI) skips the cross-family review and merges a `risk:high` PR
  once CI is green and the `Security review:` line is present (advisory since
  3 Dec 2026; the 28 Nov rule left such PRs open).
- Ordinary and `risk:low` PRs keep one fresh-context review.

The merge command names the repository (`--repo barrels-grenada/grenmet`), pins the
full 40-character sha of the PR's current head, and runs alone: no other git or
gh command in the same command line.

**Read the sha; never reconstruct one.** Take the head from
`gh pr view <num> --json headRefOid --jq .headRefOid` (cloud:
`gh api repos/barrels-grenada/grenmet/pulls/<num> --jq .head.sha`), and check it is
still the sha CI and the review named. An agent that extended a 9-character
prefix to 40 characters instead got it wrong and the hook refused the merge; a
sha is never retyped, extended or inferred.

Files fall into three groups:

| Group | Files | Who merges |
| --- | --- | --- |
| Ordinary | everything not listed below | the agent, under steps 0 to 5 |
| Agent rules | skills, role briefs and anything else under `.claude/` or `.agents/` not listed as enforcement, `docs/agents/`, the root `AGENTS.md`, guardrail tests (`scripts/guardrails/*.test.mjs`) | the owner, after the security review below |
| Enforcement | `.claude/hooks/`, `.claude/settings.json`, `.codex/`, `.agents/` settings, `.github/` (workflows, dependabot, CODEOWNERS), `infra/github/`, any `CODEOWNERS`, `.husky/`, `.devcontainer/`, `.vscode/`, `.mcp.json`, `.gitleaks.toml`, `skills-lock.json`, the root `package.json`, `pnpm-workspace.yaml`, `.npmrc`, `pnpm-lock.yaml`, `scripts/agents/`, `scripts/ci/`, `scripts/production/`, `scripts/ops/`, `scripts/monitoring/`, `scripts/verification/` except `e2e-api.sh`, the guardrail scripts that are not tests | the owner, always; the hook refuses an agent merge whatever the PR body says |

`scripts/verification/e2e-api.sh` (the browser-test stack script) is agent-merge, with a security review on any change to its guards; the rest of `scripts/verification/` stays owner-only (the factory runs it with real credentials).

The per-module tier list is data, not code: `apps/api/fastapi/module-tiers.json` is an ordinary path, so an agent adds a new module there at `high` and merges the PR (it is `risk:high`, so it needs the security-reviewer pass). `scripts/guardrails/risk-tier.mjs` enforces that the list never loosens: the `Module tier list` job in `ci-web.yml` (dev tip script, merge-commit list read as data, part of Build Web Apps) fails a PR that lowers a module's tier against the dev tip, or adds one below `high` (a release PR whose head is already on dev or staging is also compared with its own base, so a tier raised on dev after the cut is not a lowering); a package missing from the file is `high`, so a removal loosens nothing and passes. Only the owner merges such a PR.

Weekly owner batch (#2624): before the Sunday sprint review, run `node scripts/agents/owner-queue.mjs` (add `--post <issue>` to comment the table). It lists the open owner-merge PRs with CI, mergeable state, the Security review line for the exact head and shared files, and suggests a merge order with overlapping PRs adjacent. It only reports; the owner merges, one sitting a week.

The lockfile and workspace files are owner-merge on their own, so dependency
bumps, Dependabot's included, go to the owner.
Agents do not edit the hooks, `.claude/settings.json`, `.codex/` or
`scripts/agents/settings/` at all: `protect-files.mjs` refuses it, so the owner
makes those edits by hand. An agent may still prepare the change as a written
proposal or a patch file for the owner.

A PR that changes an **agent rules** file is merged by the agent (owner, 3 Dec
2026). The agent gets CI green, gets the fresh-context review, and adds one line to the PR body for the
exact head, alone on its line:

```text
Security review: no open findings (<reviewer>, <full 40-character head sha>)
```

The staging promotion and the review gate parse it with one module, `scripts/agents/review-lines.mjs`: it also accepts `; <free text>` after the sha inside the parentheses (for example `; delta after a full pass at c7008ac04`), but nothing after the closing parenthesis. A line inside an HTML comment does not count. The merge hook is still strict, so write the plain form when you attest.

- Add it only after a Claude `security-reviewer` pass on that head reported no
  open finding. A new push changes the head, so the review runs again and the
  line is rewritten with the new sha.
- Then merge it like any other PR, alone in its command, and send a phone alert
  that names the PR and lists the agent-rules files it changed. If the pass
  finds anything, fix it and run it again; if it cannot be made clean, leave the
  PR open, alert the owner with the blocker and set the outcome to `manual`.

**Why one security review and not a second model.** This lane used to need a second body
line, `Codex review: no blocking findings (<head sha>)`, and the point of it was
that Codex is a *different* model: two Claude reviewers share most of their
blind spots. The Codex GitHub connector is not connected to this repository, so
`@codex review` only answers "create a Codex account and connect to github", and
that line could never be obtained — every agent-rules PR was silently
unmergeable (#1991, #1853). On 3 Dec 2026 the owner
decided agents merge as much as possible to `dev`, so this lane needs only the
security line, which the hook checks, and no Codex line. That check is not proof
either: the line is the agent's own statement (see the backstop note below), so
it only holds for an agent that does not write a line it did not earn. The
enforcement lane stays unconditionally owner-merge.

**Phone alert.** Use the session's push-notification tool when it has one
(Claude Code: `PushNotification`). The fallback is the
`factory-landed` issue, #2663
([factory.md](factory.md) → Follow-ups). A session without the tool posts the
same text as a comment on it: write the text to a file
and run
`gh api repos/barrels-grenada/grenmet/issues/<n>/comments -F body=@<file>`.

The body lines are the agent's own record that the reviews happened, which the
hook can check; they are not proof. The backstop is GitHub's branch rulesets,
which agents cannot edit: required CI on `dev`, and `staging` and `main`
protected so only the owner's merge reaches them.

**Rulesets.** `infra/github/rulesets.json` is the committed copy of the branch
rulesets, which are what make "PR required" and "required checks" true.
`pnpm guardrails:rulesets` compares it with GitHub, and
`.github/workflows/rulesets-drift.yml` does the same on every PR into a
long-lived branch and weekly. Today `dev`, `staging` and `main` each require a
PR and the same six checks, with no bypass actors. The review worker's
`Factory review` statuses are advisory: the snapshot does not list them as
required checks, so the reviews in [Merging into dev](#merging-into-dev) are
the agent's duty and the hook's check, not a server rule. If review contexts
are added later they must be pinned to the dedicated status App's integration
ID in both GitHub and the snapshot; do not treat user-created review statuses
as trusted.
After changing a ruleset, run `node scripts/guardrails/github-rulesets.mjs
--snapshot` and commit the result.

## Blast-radius gate

**Before every push, builders run `pnpm guardrails:fast`** (`node scripts/guardrails/fast.mjs`,
about 3 s; `--all` runs every check, `--dry-run` lists what the diff selects). It reads the
diff against the merge base with `origin/dev` plus untracked files, and runs only the checks
that diff touches, the same ones CI runs: `docs/env-reference.md` freshness, ADR citations and
index, `docs/api/routes.md` freshness, the portfolio delivery map, the AGENTS.md chain and its
Codex byte budget, and the blast-radius range check. Each of those cost a full CI round when
CI found it first (#3131, #3113, #3116, #3112, #3119). A failure here fails in CI the same way.

A change is not done when the named file passes `pnpm fix` and `pnpm type-check`.
Run `pnpm guardrails:staged` (FastAPI route or schema changes must be paired with
`openapi.json`; CI runs the same check), then grep for every remaining consumer of
the symbols you touched and verify each affected layer. The script covers one
case, not the general one. The gate finds impact; it does not override explicit
file limits or authorize unrelated work.

Two FastAPI changes need no companions. Startup plumbing in `src/main.py`
(imports, `lifespan`, middleware and exception-handler definitions,
`app.add_middleware` lines) is exempt automatically. A route refactor whose
regenerated `openapi.json` has no diff is declared with the commit trailer
`API-Contract: unchanged` on every commit that touches a route or schema file.
That works in the CI range check only, and CI's OpenAPI regeneration check
still fails the PR if the declaration is wrong. The trailer covers the OpenAPI
contract only: a change in documented behaviour (permissions, status meanings)
still updates `docs/api/contracts.md`.

| If you change… | Also verify… |
| --- | --- |
| A FastAPI route or schema | regen `openapi.json` → `pnpm generate:api-client` → `pnpm check:drift` → `pnpm generate:api-routes`; `docs/api/contracts.md` only for a removed, public, webhook or re-secured route, a breaking change, or a route it already describes (the check names the reason); every web consumer of the generated hook or type |
| A SQLAlchemy model | Alembic revision for the right database (main or `src/<domain>/alembic.ini`); seeds; `openapi.json` if it surfaces in a schema |
| A permission key | `src/auth/permissions.py` catalogue (enforced by `tests/auth/test_permission_registry.py`); UI gating in gaa-admin |
| Auth behaviour (`packages/auth`) | every app using it plus delegating apps (docs, gms via `AUTH_API_URL`) |
| A domain baseline (`src/<domain>/migrations/drizzle-history.json`) | never edit it: it verifies adopted production history; new schema work is a new Alembic revision |
| A consolidated admin route | the other folded modules in gaa-admin |
| A `@barrelsgd/ui` primitive | every app importing it |

## Session handoff

Claude Code and Codex share one working tree on a host or devcontainer; separate
cloud environments do not, so there the handoff travels on the PR: the author
posts the block `pnpm agents:handoff` prints as a PR comment (see
[roles.md](roles.md)). A
`SessionStart` hook tails `SESSION_LOG.md` (main checkout root, gitignored,
shared by every worktree) into context; read it before assuming a task is
untouched. After a meaningful chunk of work, append one entry: timestamp, tool,
summary, files, friction issues, next step, newest at the bottom. A read-only
reviewer appends nothing; the author records the review outcome (`AGENTS.md`).
If you worked around anything, run the `file-friction` skill. For tool switches,
follow [tool-usage.md](tool-usage.md).

### Context reset

Long sessions get slower, dearer and forgetful: auto-compaction is lossy, and
practitioner guides put the quality drop-off well before the window fills (about
60%; a heuristic, not a measured limit). So:

- **One session, one task.** Start a fresh session after each merged PR and
  whenever the work changes area. Do not carry a finished task into the next one.
- **Reset at about 60% context**, or when you notice the signs: forgetting a
  decision made earlier, contradicting yourself, or rewriting code already
  validated. Do not start a multi-file change in a session that is already long.
- **Before resetting, write the handoff** to `SESSION_LOG.md`: at most 10 lines
  covering state (branch, head SHA, PR), what is done, what is next, and open
  decisions. Put detail in the PR body or an issue, not the log. The next session
  reads the tail of the log and the PR, not the old transcript.
- Anything that must survive every reset goes in `AGENTS.md`, a hook or a test,
  not in the conversation.

## Editing agent instructions

- Keep the root `AGENTS.md` a short map (about 10 KB): commands, hard rules,
  the instruction map and links. Research on repository context files found that
  extra requirements lower agent success and raise cost, so add a root rule only
  when an agent got it wrong without it and the code cannot show it.
- Put directory rules in nested `AGENTS.md` files and update the instruction map;
  put operational detail in a doc under `docs/` and link it.
- A rule that must hold every time belongs in a hook or a test, not in prose.
- Codex reads the root file and each nested file down to the working directory up
  to `project_doc_max_bytes` in `.codex/config.toml`;
  `scripts/guardrails/check-agent-config.test.mjs` checks every chain fits.
- Record durable domain rules in domain docs and durable agent conventions in the
  relevant `AGENTS.md`; ask only when the lasting rule or its scope is ambiguous.

## Hooks

Hook scripts live in `.claude/hooks/` and are wired in `.claude/settings.json`
(Claude Code) and `.codex/config.toml` (Codex), so one script serves both tools.
`block-dangerous-git.mjs` blocks force pushes (`--force`, `-f`, `+ref`),
`git reset --hard`, `git clean -f`, forced branch deletes, `git checkout .`,
`git restore .` (unstaging with `--staged` is allowed), `git stash clear`, forced
switches and worktree removals. Input it cannot parse is refused (exit 2),
not waved through. It refuses a `git push` to `dev`, `staging` or
`main` in any form (`origin dev`, `HEAD:dev`, `-u origin main`,
`x:refs/heads/staging`, or a push with no branch named while one of them is
checked out), a tag push (`--tags`, `--follow-tags`, `--mirror`, `refs/tags/`,
`tag <name>`), a remote delete (`--delete`, `-d`, `--prune`, `:branch`),
`--all`, and a destination it cannot read (a variable, a wildcard or a command
substitution); task-branch pushes pass. It reads `git push --repo`, refuses
`git -c alias.*` on any command, `-c` keys that reroute a push, `git config`
writes of alias, push and remote keys, and a bare push while a push refspec or
`push.default matching` is configured. A git push or gh command inside an
inline interpreter script (`python -c`, `node -e`, `perl -e`), `find -exec`,
`xargs`, `parallel`, `su -c` or `docker exec` is refused because the hook cannot
read it. `gh api` writes to a PR's endpoints, refs, tags, file contents or
branch settings are refused (creating a PR and commenting are not), and
`gh pr edit --base` is refused unless it targets `dev`. It also scans
commands inside `bash -c`, `sh -c` and `eval`, with combined or long flags
before `-c` (`bash -lc`, `bash --login -c`). `gh pr merge` is allowed only in
one exact shape, read the way the shell reads it (quotes and line continuations
removed, so `gh pr "merge"` is still a merge; wrappers such as `xargs`, `env`,
`sudo`, `timeout`, `nice` and `heavy`, `if`, `!`, subshells and `-R` before `merge` are
looked through): `gh pr merge <number|url> --repo barrels-grenada/grenmet [--merge]
[--delete-branch] --match-head-commit <full head sha>`, alone in its command. Anything else blocks: `--admin`,
`--auto`, `--squash`, `--body`, another repository (`-R`, `--repo`, a PR URL,
`GH_REPO`), a chained `gh pr edit --base`, a `cd`, a PR not named in the
command, no `--repo`, or no pinned head. The PR's base must be `dev` and its
current head must equal the pinned sha (base, head and body come from one REST
call); an unknown base, head, file list or PR body blocks, and `staging` and
`main` always block. A PR that changes an enforcement file always blocks; one
that changes an agent-rules file is agent-merge once the security review line
for the head is present, and the hook blocks the merge while it is missing — a
rule it states, not one it can prove, since the line is self-attested
(see [Merging into dev](#merging-into-dev)). The
REST merge is accepted in one shape only, under the same rules:
`gh api -X PUT repos/barrels-grenada/grenmet/pulls/<number>/merge -f sha=<full head sha> -f merge_method=merge`
(plus `--jq`, `--silent` or a redirect). `gh alias`, GraphQL merge mutations,
`gh api …/merges` and any other call to a merge endpoint block. Known gaps: a
tag pushed by its bare name (`git push origin v1.2.3`), a bare push after `cd`
into another checkout, a push built by code the hook does not recognise as a
runner (a script file, an obfuscated interpreter call), and edits to the
enforcement files through tools other than Write, Edit, apply_patch and shell
redirects (`cp`, `sed -i`, a script). This is a best-effort filter, not a sandbox: the real controls are
the rulesets, the owner's merge into `staging`, and the permission rules in
`.claude/settings.json` and the Codex command rules
(`scripts/agents/settings/`), which a parity test keeps in step.
`protect-files.mjs` blocks `.env*` writes and edits to the generated API client.
Claude Code also enforces `permissions.deny` in `.claude/settings.json`, which a
hook cannot override. In Codex these hooks sit alongside its own sandbox and
approval policy.
`session-handoff.mjs` prints the newest `SESSION_LOG.md` entries first, capped
under both clients' preview limits. `audit-log.mjs` logs every Bash command to
the main checkout's `.agents-bash-audit.log`, redacting credentials and rotating
at 5 MB.
`verify-before-stop.mjs` (Stop, both clients) sends an agent back once when its
changes since `origin/dev` are neither committed and pushed (GitHub CI then checks
them) nor match the receipt a passing `pnpm verify:changed` writes to the
worktree's git dir; the agent pushes, runs the checks, or says in one line why it
is stopping first. It reads only and never runs a check itself.

For UI work, `pnpm ui:screenshots --app <app> --path <route>` renders a running
dev server at 375 and 1280 px in light and dark mode into `.ui-review/` and flags
horizontal overflow, console errors and failed requests. `/ui-check` feeds the
PNGs to a fresh-context reviewer and repairs at most two rounds per finding.
Codex has a second, per-machine hook for heavy commands; see
[tool-usage.md](tool-usage.md) → Heavy commands.
To extend the git blocklist, edit `DANGEROUS_PATTERNS` in
`block-dangerous-git.mjs` and add a blocking case (and, for phrases that can appear
in quoted text, a non-blocking case) to
`scripts/guardrails/agent-hook-behavior.test.mjs`.
