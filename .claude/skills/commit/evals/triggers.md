# commit trigger cases

Checked by hand in fresh Claude Code and Codex sessions; see docs/agents/skill-standard.md → Testing.

## Should trigger

- The HR roster fix is done and tests pass; ship it.
- Commit this and push it to dev.
- (Routine) The issue's checks pass; run the commit gates and open the PR to dev.

## Should not trigger

- Write me a commit message for this diff, but don't commit anything.

## Expected behaviour

Runs the targeted tests of what changed and the risk-tier review, commits with a conventional message, pushes the task branch, opens a PR into dev and marks it ready with gh pr ready (a draft can never merge), merges it once CI is green on its head and the fresh-context review is clean (an agent-rules PR records a clean security-reviewer pass for its head in the PR body and then merges; an enforcement-file PR is left for the owner to merge), sends the owner a phone alert — including when the PR could not be merged, marked not merged with the blocker quoted — and stops there: the dev to staging PR is opened and merged by promote-staging.yml at the daily cuts, never by hand (a routine does the same from its own branch); ends with the Changed/Gates/Landed/Outcome/Friction recap.
