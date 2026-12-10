# land trigger cases

Checked by hand in fresh Claude Code and Codex sessions; see docs/agents/skill-standard.md → Testing.

## Should trigger

- Is PR 2674 ready to merge?
- What is #2707 waiting on?
- Land 2702 into dev once it is green.
- Check the checks, review line and inline review comments on PR 2664.

## Should not trigger

- Merge the staging PR into main.
- Run the pre-merge checks on this branch.
- Write the security review line on PR 2674.

## Expected behaviour

Runs `node scripts/agents/land.mjs <pr> --gate` and reports the verdict line and the `Gate:` line. Reads the inline comments before `--merge`, which runs the review gate itself and refuses when it fails. Stops on `OWNER-MERGE`, waits on `WAIT`, and never merges by a hand-typed `gh pr merge`.
