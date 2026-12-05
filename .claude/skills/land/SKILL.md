---
name: land
description: "Reports whether one pull request into dev is ready to merge (head sha, check counts and failing or pending check names, the Security review line for the exact head, inline review comments on the head, owner-merge and agent-rules paths) as one verdict line, and merges it pinned to that head when the verdict is READY. Use when asked whether a PR is ready, green or mergeable, what a PR is waiting on, or to land or merge a PR into dev."
allowed-tools: Bash(node scripts/agents/land.mjs *), Bash(node scripts/agents/review-gate.mjs *)
---

# Land a pull request into dev

`scripts/agents/land.mjs` replaces the hand-typed `gh pr view`, `gh pr checks`, comments and `gh pr merge` pipeline. Run it; do not rebuild the pipeline by hand.

## Steps

1. Read the state. Run exactly:

   ```bash
   node scripts/agents/land.mjs <pr>
   ```

   Done when you have the last line, the verdict. Add `--json` to parse it.

2. Act on the verdict:

   | Verdict | Exit | Do |
   | --- | --- | --- |
   | `READY` | 0 | Go to step 3. |
   | `WAIT: <reason>` | 4 | Checks are running. Do not fix anything; run it again later in the foreground. |
   | `BLOCKED: <reason>` | 1 | Fix the named cause (failing check, conflicts, draft, missing `risk:*` label, wrong base) and run it again. For a missing or stale `Security review:` line, get a clean review of this head, then use the `attest` skill. |
   | `OWNER-MERGE: <paths>` | 3 | Stop. Never merge; alert the owner with the PR number and the paths. The `Also:` line lists what else is open. |

   Exit 2 is a usage or GitHub read error; exit 5 means a merge was tried and is not confirmed.

3. Read every line under `Comments:` before merging: they are inline review comments made on this head, by CodeRabbit or people. Answer any that names a real defect. They never change the verdict, so reading them is your step.

4. Run the full gate, which also checks the review record and CodeRabbit severities that `land` does not read: `node scripts/agents/review-gate.mjs <pr>`. Continue as `docs/agents/workflow.md` → Merging into dev allows.

5. Merge. Run exactly:

   ```bash
   node scripts/agents/land.mjs <pr> --merge
   ```

   Done when the output ends with `MERGED <time>`. Any other last line (`REFUSED`, `MERGE FAILED`, `NOT MERGED`, `NOT CONFIRMED`) means the PR is not merged: report that line.

6. Send the owner the phone alert for the merge, or for the PR left unmerged with its verdict line quoted.

## Rules

- `--merge` merges only on `READY`, with `--merge --match-head-commit <full head sha>`. It refuses a base other than `dev`, never merges a PR that touches an owner-merge path, and never arms auto-merge.
- A line for an older head is stale, not present: the staging cut reads the same rule.
- One PR per run. For the whole queue use `node scripts/agents/pr-queue.mjs`.
- `--repo owner/name` reads another repository; only `Marcus100/grenmet` can be `READY`.
