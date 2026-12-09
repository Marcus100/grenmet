# Issue tracker: GitHub

**Status:** Active reference  
**Owner:** Barrels Grenada engineering  
**Last updated:** 2026-11-21

Issues and PRDs for this repo live as GitHub issues in `barrels-grenada/grenmet`. Use the `gh` CLI for all operations. In a cloud session `gh issue` and `gh pr` are blocked: use the `gh api` REST forms in [tool-usage.md](tool-usage.md) → GitHub from a cloud session.

## Conventions

- **Create an issue**: write the body to a file, then `gh issue create --title "..." --body-file <file>`. One command per call; no heredocs or long inline `--body`.
- **Read an issue**: `gh issue view <number> --comments`, filtering comments by `jq` and also fetching labels.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Comment on an issue**: write the comment to a file, then `gh issue comment <number> --body-file <file>`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`. Who may apply `ready-for-agent`: [triage-labels.md](triage-labels.md).
- **Close**: `gh issue close <number> --comment "Evidence: <run url | sha | endpoint | screenshot>"`; check the evidence in the same session (#2794)

Infer the repo from `git remote -v` — `gh` does this automatically when run inside a clone.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number> --comments` and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh pr list --state open --json number,title,body,labels,author,authorAssociation,comments` then keep only `authorAssociation` of `CONTRIBUTOR`, `FIRST_TIME_CONTRIBUTOR`, or `NONE` (drop `OWNER`/`MEMBER`/`COLLABORATOR`).
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either — resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --comments`.

## Closing issues (moved from the root `AGENTS.md`, #2765)

A `Fixes #N` in a commit message closes the issue when the commit reaches `dev`
(the `close-issues-on-dev` workflow; GitHub alone only closes on `main`). Triage
labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`,
`wontfix` (`docs/agents/triage-labels.md`).
