# worktree-cleanup trigger cases

Checked by hand in fresh Claude Code and Codex sessions; see docs/agents/skill-standard.md → Testing.

## Should trigger

- Clean up my merged worktrees.
- land said `worktree cleanup: kept`; sweep the old ones.
- Free disk: prune task worktrees whose PRs are merged.

## Should not trigger

- Create a new worktree for issue 2402.
- Delete the remote branch of PR 2674.

## Expected behaviour

Runs `node scripts/agents/worktree-clean.mjs --merged` first, reads the kept reasons, and only then `--merged --apply`. Never uses `--force`, `git branch -D` or `git clean`, and never removes the main checkout.
