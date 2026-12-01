# How we work: Scrum

**Status:** Active  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-12-01 (one rule for opening the staging pull request; v1.15.0 published)  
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
| Wednesday 17:00 | Release cut | `dev → staging` pull request with a recap (see below) |
| Wednesday from 21:00 | Release | Go or no-go, then production |
| Thursday | Backlog refinement | Split, size and clarify the next items |
| Sunday 15:00 | Sprint review | Show what is done against the goal; the owner accepts or rejects it |
| Sunday 15:30 | Retrospective | One or two changes to how we work, filed as issues |

The sprint goal is protected. A new request goes to the backlog unless it is
urgent (production is broken, data is at risk, or the owner says so).

## Weekly release train

Releases happen at night, from 21:00 Grenada time, so a production deploy
lands when traffic is lowest and the owner is at the keyboard (owner, 1
December 2026, replacing the Tuesday 09:00 cut and Wednesday 08:00 decision of
29 November). Wednesday always has a release; any other night can have one on
request (below).

1. **Wednesday 17:00, cut.** The Scrum Master opens the `dev → staging` pull
   request with a recap at the cut without a separate request, or when the
   owner asks for a release on request. Nobody opens it after ordinary merges
   into `dev` (`docs/operations/release-runbook.md`). 17:00 leaves time for
   the owner to merge it, for the staging deploy and smoke run, and for the
   browser checks before 21:00. From the cut until the release, only release
   fixes are added to that pull request. This is a convention, not a block:
   work keeps landing on `dev` and waits for the next release. While the
   repository variable `PROMOTE_STAGING_ENABLED` is `true`,
   `promote-staging.yml` opens and merges the staging pull request itself, and
   the Scrum Master only reads its results.
2. **Wednesday evening, staging check.** The Scrum Master watches the staging
   pipeline and the `staging-smoke.yml` run (the automatic check of the main
   pages and API after a staging deploy), then checks the items labelled
   `staging-check` in a browser. There is no overnight soak, so this check is
   not skipped.
3. **Wednesday from 21:00, go or no-go.** The Scrum Master recommends and the
   owner decides. Go needs a green smoke run and the browser checks done. On
   go, the owner merges `staging → main`, publishes `vX.Y.0` and approves the
   production deploy. If the smoke run is red, the recommendation is to skip
   the week; the fixes go in the next release.
4. **Thursday morning, watch.** The stand-up report covers the night's
   production checks. The Scrum Master posts the release notes, the rollback
   steps and a draft Commit post.

### Release on request

The owner can call a release on any night (first used on 29 November 2026
for `v1.15.0`). It follows the same gates, compressed into one sitting, and
also starts the production step from 21:00:

1. **Land what is ready.** Before the cut, the Scrum Master merges every pull
   request into `dev` that has green CI and a clean review, including
   CodeRabbit's comments read (owner, 29 November 2026). Work still being
   built waits for the next release instead of holding this one.
2. **Cut.** The Scrum Master opens the `dev → staging` pull request, or
   reuses the open one, **ready for review, not as a draft**: GitHub hides the
   merge button on a draft.
   The owner merges it once every required check is green on the final `dev`
   head. Each new merge into `dev` restarts those checks.
3. **Staging check.** The Scrum Master watches the staging pipeline and the
   smoke run, then checks the changed pages in a browser. There is no
   overnight soak, so this check replaces it and is not skipped.
4. **Production.** The owner's decision to continue is the go. The Scrum
   Master opens the `staging → main` pull request and writes the notes and
   the exact `gh release create` command. The owner merges, publishes the
   release and approves the production deploy, as in the weekly train.

While `PROMOTE_STAGING_ENABLED` is `true`, the cut belongs to
`promote-staging.yml` here too, and the Scrum Master does not open, edit or
merge the staging pull request.

A release on request does not replace the weekly train. Wednesday's release
still happens if `dev` has new work; if it has nothing user-visible, that week
is skipped.

Versions: each release bumps the minor number (`v1.15.0`). A hotfix bumps the
patch number (`v1.15.1`). Releases are at night on any day the owner chooses;
a hotfix for something broken can go out at any time.

## The board

- Each sprint is a GitHub milestone (`Sprint 1`, `Sprint 2`, ...), due on its
  Sunday.
- Each item is sized with a label: `size:S` is 1 point (under half a day),
  `size:M` is 3 points (about a day) and `size:L` is 5 points (two or three
  days). Anything bigger than L (called XL) is split before it enters a sprint.
- After two or three sprints, the average points done per week (velocity) sets
  how much planning pulls in.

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
7. Its issue is closed, or the issue says what is left and why.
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
gate enforced and staging smoke green, so the first weekly release (2 December)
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
