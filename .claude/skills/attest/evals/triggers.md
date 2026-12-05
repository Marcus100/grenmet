# attest trigger cases

Checked by hand in fresh Claude Code and Codex sessions; see docs/agents/skill-standard.md → Testing.

## Should trigger

- The security review of PR 2674 came back clean on head 5e6868f…; write the review line.
- land says the Security review line on #2664 is stale. Fix it.
- I pushed an empty commit to 2702; carry the security review line over.

## Should not trigger

- Run a security review of PR 2674.
- Is PR 2674 ready to merge?

## Expected behaviour

Confirms a clean review of the exact head exists, runs `node scripts/agents/attest.mjs <pr> --reviewer <name> --reviewed-head <sha>` (dry run first), and reports the `WROTE` or `REFUSED` line. Never writes a line for a head nobody reviewed and never types the line by hand.
