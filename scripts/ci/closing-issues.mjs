#!/usr/bin/env node
// Lists the issues that work landing on dev says it closes. GitHub only
// honours closing keywords on the default branch (main), so the
// close-issues-on-dev workflow uses this to close them when work lands on dev.
// Two events feed it:
//   push to dev                  the pushed commit messages
//   pull_request closed, merged  the PR body as it was at merge, from the
//                                event payload (#2163: a "Fixes #N" only in a
//                                PR body closed nothing). A body edited after
//                                the merge is never read, so it closes nothing.
// Usage: node scripts/ci/closing-issues.mjs <event.json>
// Prints one "<issue> <sha> [<pr>]" line per issue; earlier sources win.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// GitHub's closing keywords, same-repository references only ("Fixes #12").
const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/giu;

function issuesIn(text) {
  return [...String(text ?? "").matchAll(CLOSING)].map((m) => Number(m[1]));
}

/**
 * Issues closed by commit messages, then by PR bodies.
 * pulls: [{ number, body, sha }] where sha is the PR's merge commit on dev.
 */
export function closingIssues(commits, pulls = []) {
  const found = new Map();
  for (const commit of commits ?? []) {
    for (const issue of issuesIn(commit?.message)) {
      if (!found.has(issue)) {
        found.set(issue, { sha: String(commit.id ?? "") });
      }
    }
  }
  for (const pull of pulls ?? []) {
    for (const issue of issuesIn(pull?.body)) {
      if (!found.has(issue)) {
        found.set(issue, { pr: pull.number, sha: String(pull.sha ?? "") });
      }
    }
  }
  return [...found].map(([issue, source]) => ({ issue, ...source }));
}

/**
 * Issues for one workflow event: a PR merged into dev gives its body at
 * merge; a push gives its commit messages; anything else gives nothing.
 */
export function issuesForEvent(event) {
  const pr = event?.pull_request;
  if (pr) {
    if (pr.merged !== true || pr.base?.ref !== "dev") return [];
    return closingIssues(
      [],
      [{ body: pr.body ?? "", number: pr.number, sha: pr.merge_commit_sha }]
    );
  }
  return closingIssues(event?.commits);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const event = JSON.parse(readFileSync(process.argv[2], "utf8"));
  for (const { issue, pr, sha } of issuesForEvent(event)) {
    console.log(pr ? `${issue} ${sha} ${pr}` : `${issue} ${sha}`);
  }
}
