# How we work: Scrum

**Status:** Active  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-09 (Definition of Ready, backlog classes and intake rule after the first full refinement)  
**Started:** Monday 30 November 2026

Grenmet runs one-week Scrum sprints. This page records what the owner and the
engineering team agreed on 29 November 2026. If any of it changes, update this
page in the same pull request.

## Roles

- **Product Owner:** the owner. Decides what gets built and in what order,
  accepts finished work, and makes the production release decisions.
- **Scrum Master:** the coordinating agent session. Runs the events, keeps the
  board accurate, posts the daily report and clears impediments.
- **Developers:** the coordinating session and its builder agents (Claude Code
  and Codex). Each piece of work goes in its own worktree and lands through a
  pull request into `dev` (`docs/agents/workflow.md`).

## Product goal

> Every live Barrels product is safe to run and ready to sell.

Each sprint goal moves towards it. When choosing between backlog items, put
safety first (monitoring, backups, security, a green release pipeline) and the
things a paying business needs next.

## Sprint rhythm

Sprints run Monday to Sunday, and every day is a working day.

| When | Event | What happens |
| --- | --- | --- |
| Monday 09:00 | Sprint planning (30 min) | Agree the sprint goal, pull sized items into the milestone |
| Every morning | Daily stand-up report | Done since yesterday, next, impediments; posted as a phone alert and in `SESSION_LOG.md` |
| Every day 09:00 and 17:00 | Staging cuts | `dev → staging`, automatic (see below); the morning cut has backup slots at 09:47 and 10:17 |
| Every night from 21:00 | Release | Go or no-go, then production |
| Thursday | Backlog refinement | Split, size and clarify the next items |
| Sunday 15:00 | Sprint review | Show what is done against the goal; the owner accepts or rejects it |
| Sunday 15:30 | Retrospective | One or two changes to how we work, filed as issues |

The sprint goal is protected. A new request goes to the backlog unless it is
urgent (production is broken, data is at risk, or the owner says so).

## Daily release train

Production gets a release every night, and staging gets fresh work twice a
day (owner, 2 December 2026, replacing the weekly Wednesday train of
1 December). Small daily releases are easier to check and to roll back than
one large weekly release. The 21:00 start is unchanged: traffic is lowest and
the owner is at the keyboard.

| Time (Grenada) | Step | Who |
| --- | --- | --- |
| 09:00 | **Morning cut:** `dev → staging`. The Scrum Master checks the `staging-check` items in a browser by midday. | `promote-staging.yml` |
| 17:00 | **Evening cut:** `dev → staging` again, with whatever landed since the morning. | `promote-staging.yml` |
| 17:00 to 21:00 | **Staging check:** the staging pipeline, the `staging-smoke.yml` run, and browser checks of the evening cut. | Scrum Master |
| From 21:00 | **Go or no-go**, then production: the owner merges `staging → main`, publishes the release and approves the deploy. | Owner decides, Scrum Master prepares |
| Next morning | **Watch:** the stand-up report covers last night's production checks. | Scrum Master |

1. **The cuts run themselves** while the repository variable
   `PROMOTE_STAGING_ENABLED` is `true`: `promote-staging.yml` opens the
   `dev → staging` pull request and merges it once the required checks pass
   (`docs/operations/staging-promotion-automation.md`). It is on since 2 Dec
   2026, and agents never open or merge that pull request by hand while it is;
   automatic production rollback is on too. A manual cut happens only when
   the owner asks, with the automation off or held: the Scrum Master then
   opens the pull request and the owner merges it.
   Nobody opens one after ordinary merges into `dev`.
2. **Production takes what is on staging at 21:00**, never anything newer.
   The Scrum Master writes the notes and the exact `gh release create`
   command, and recommends go or no-go.
3. **Skip, never force.** No release that night if staging has nothing new,
   the smoke or journeys run is red, or the browser checks found a problem.
   A red or aborted smoke or journeys run is a hard stop, not a judgement: the
   tree is never tagged staging-verified (the end-to-end testing decision (#3077)), so `promote production`
   refuses it. Re-run the journeys on the same commit if the run was aborted or
   flaky (`docs/operations/release-runbook.md`); a real fix rides the next cut,
   which the red night does not block. There is no override (owner decision,
   9 Dec 2026): fix and re-run.
   A skipped night needs no meeting, only a line in the stand-up report.
4. **Data-changing migrations** (a contract migration that deletes or renames
   data, flagged in the promotion pull request) go out only on a night the
   owner explicitly approves them, after the backup gate passes. Additive
   migrations go out any night.
5. **A hotfix** for something broken in production can go out at any time,
   through the same staging step, compressed into one sitting.

### Release on request

The owner can still call an extra release at any time (first used on
29 November 2026 for `v1.15.0`). It follows the same gates in one sitting:

1. **Land what is ready.** The Scrum Master merges every pull request into
   `dev` that has green CI and a clean review, including CodeRabbit's comments
   read (owner, 29 November 2026). Work still being built waits.
2. **Cut.** Run `promote-staging.yml` by hand, or, while it is off, open the
   `dev → staging` pull request **ready for review, not as a draft** (GitHub
   hides the merge button on a draft).
3. **Staging check.** Watch the staging pipeline and the smoke run, then check
   the changed pages in a browser. This check is not skipped.
4. **Production.** As in the nightly step above.

Versions: each nightly release bumps the minor number (`v1.18.0`). A hotfix
bumps the patch number (`v1.18.1`).

## The board

- Each sprint is a GitHub milestone (`Sprint 1`, `Sprint 2`, ...), due on its
  Sunday.
- Each item is sized with a label: `size:S` is 1 point (under half a day),
  `size:M` is 3 points (about a day) and `size:L` is 5 points (two or three
  days). Anything bigger than L (called XL) is split before it enters a sprint.
- Sprint work first: builders and factory routines take the current sprint's
  issues before anything else (outside it only for an `incident`, or when the
  owner names the issue directly), `scripts/agents/pick-issue.mjs` orders the queue
  and says why, and `scripts/agents/sprint-share.mjs` reports the sprint share
  of closed issues and merged PRs for the Sunday review.
- After two or three sprints, the average points done per week (velocity) sets
  how much planning pulls in. Plan by what CI and review can absorb, not by how
  fast agents can build: review and CI are the limit.

## The backlog

Open issues are the Product Backlog. Milestones are sprints only. Refinement
puts each open issue in one class, shown by its label (first full refinement:
9 December 2026, all 401 open issues, applied with the owner's approval). Who
may apply `ready-for-agent` (a trusted labeler, one allowed `area:` label) is
in [triage-labels.md](agents/triage-labels.md); what else the factory checks
(no `agent-claimed`, no open task pull request) is in the `factory-run` skill.

| Class | Label | Meaning | Who picks it |
| --- | --- | --- | --- |
| Ready | `ready-for-agent` | Meets the Definition of Ready below | Builders and factory routines |
| Needs shaping | `needs-shaping` | Wanted, but missing part of the Definition of Ready; a comment lists what | Thursday refinement |
| Needs the owner | `ready-for-human` | A decision, credential, console action, money or client conversation, or work an agent could not finish; a comment names it | The owner |
| Epic | `tracking` | A parent whose work is in its sub-issues | Nobody builds it directly |
| Idea | `idea` | A possibility with no near-term commitment; no milestone | Nobody until refinement promotes it |
| Not yet triaged | `needs-triage`, `needs-info` | New from an outsider, or waiting on its reporter | The owner only |

### Definition of Ready

An issue gets `ready-for-agent` only when an agent could build it without
guessing:

1. **Why:** who it is for, or the problem it solves.
2. **Acceptance criteria** someone can check.
3. **A size:** S, M or L. Bigger is split first.
4. **Where it lives:** the app or module, its parent epic, and any ADR or doc
   to read.
5. **No open owner decision** blocks it.

### Intake

- New ideas from brainstorming, and follow-ups an agent finds in planning or
  review, are filed with `idea` or `needs-shaping`, never straight to
  `ready-for-agent`.
- Friction, red CI, alerts and roadmap items an agent hit itself keep their
  own path: the `file-friction` skill and the trusted sources in
  [triage-labels.md](agents/triage-labels.md#who-may-apply-ready-for-agent).
- A tiny finding inside the files the task already touches is fixed in the
  same pull request when it is in scope; otherwise it is filed.
- Work that spans several pull requests gets an execution plan in
  `docs/exec-plans/` and an epic with sub-issues, so agents read the plan
  for context.
- Thursday refinement promotes `needs-shaping` and `idea` items to ready, and
  closes what is done (with evidence), duplicated or obsolete. Agents may
  propose classes, but the owner approves the promotions to `ready-for-agent`,
  and an issue opened by an outsider is promoted by the owner alone, never by
  an agent (triage-labels.md, "Who may apply `ready-for-agent`").

## Definition of Done

An item is done only when all of these are true:

1. Its acceptance criteria are met.
2. A test failed before the change and passes after it. A docs-only or
   configuration change says what was checked instead.
3. GitHub CI is green on the pull request's head.
4. A fresh-context review has no open blocking finding (`security-reviewer` as
   well for `risk:high`). CodeRabbit's comments on the pull request have been
   read, and each real finding is fixed or filed as an issue. CodeRabbit is
   advisory and never blocks a merge, but on 29 November 2026 it found 17 real
   defects our own reviewers missed (#2124).
5. Any API change has a regenerated `openapi.json`, generated client and route
   list.
6. It is merged into `dev`.
7. Its issue is closed, or the issue says what is left and why. A manual close
   needs an `Evidence: <run url | sha | endpoint | screenshot>` line in the
   closing comment, checked in that session; `node scripts/agents/close-evidence.mjs`
   reports closes without one (`--reopen` reopens them, #2794).
8. Known limits are written down in the pull request or the issue.
9. **Staging check.** Anything a user can see is checked in a browser on
   staging after the release cut. The `close-issues-on-dev` workflow still
   closes the issue on merge, so these issues carry the `staging-check` label.
   The Scrum Master removes the label once the page works on staging, or
   reopens the issue if it does not. An item with the label still on it does
   not count as done at the sprint review.

## Sprint 1 (30 November to 6 December 2026)

**Goal:** production is safe to run. That means monitoring switched on, a
tested backup restore, the bot check on public forms, the pre-migration backup
gate enforced and staging smoke green, so the 2 December release
can go out.

The items are in the `Sprint 1` milestone.

Progress before the sprint started (29 November, evening):
- Staging smoke is green again (#2113).
- The rollback preflight is merged (#2073).
- The backup gate is set to `enforce` (#2115).
- The Turnstile keys are set in both environments (#2114).
- The Sentry cron seat watches the production outbox (#1856).

The owner called `v1.15.0` on request the same night: it reached staging on 30
November, and the owner published it at 08:29 UTC on 30 November. Its
production pipeline succeeded and was the first to run the enforced backup gate
and the bot check.
