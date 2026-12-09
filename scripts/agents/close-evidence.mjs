#!/usr/bin/env node
// Weekly sweep for #2794: an issue closed by hand needs checked evidence.
// Lists issues closed in the last N days by someone other than the
// close-issues-on-dev bot or a linked merged PR/commit, whose closing comment has
// no `Evidence:` line and no run, commit or PR link. Report-only by default;
// --reopen reopens each offender with a comment.
//
// Usage: node scripts/agents/close-evidence.mjs [--days 7] [--repo owner/name]
//          [--reopen]
// Exit codes: 0 no offenders (or all reopened), 1 offenders reported, 2 error.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GRENMET_REPO } from "../lib/repo.mjs";

const DEFAULT_REPO = GRENMET_REPO;
const DEFAULT_DAYS = 7;
const DAY_MS = 86_400_000;
const CLOSE_WINDOW_MS = 600_000;
const BOT = "github-actions[bot]";
const EVIDENCE_LINE = /^\s*Evidence:\s*\S+/imu;
const EVIDENCE_LINK =
  /github\.com\/[\w.-]+\/[\w.-]+\/(?:actions\/runs\/\d+|commit\/[0-9a-f]{7,40}|pull\/\d+)/iu;
const REOPEN_NOTE =
  "Reopened by the close-evidence sweep (#2794): this issue was closed without an `Evidence: <run url | sha | endpoint | screenshot>` line or a linked merged PR. Check it, then close it again with the evidence.";

export function hasEvidence(body) {
  return EVIDENCE_LINE.test(body ?? "") || EVIDENCE_LINK.test(body ?? "");
}

// closer: login of the actor on the last `closed` event; viaCommit: that event
// carried a commit id (closed by a merged PR or commit).
export function isOffender({ issue, closer, viaCommit }) {
  if (closer === BOT || viaCommit) return false;
  if ((issue.closedByPullRequestsReferences ?? []).length > 0) return false;
  const closedAt = Date.parse(issue.closedAt);
  const closing = (issue.comments ?? []).filter(
    (c) => Date.parse(c.createdAt) >= closedAt - CLOSE_WINDOW_MS
  );
  return !closing.some((c) => hasEvidence(c.body));
}

export function defaultGh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`gh ${args[0]} failed: ${r.stderr}`);
  return r.stdout;
}

export function sweep({ gh = defaultGh, repo, days, reopen, now = Date.now() }) {
  const since = new Date(now - days * DAY_MS).toISOString().slice(0, 10);
  const issues = JSON.parse(
    gh([
      "issue", "list", "--repo", repo, "--state", "closed", "--limit", "500",
      "--search", `closed:>=${since}`, "--json",
      "number,title,url,closedAt,comments,closedByPullRequestsReferences",
    ])
  );
  const offenders = [];
  for (const issue of issues) {
    const events = JSON.parse(
      gh(["api", `repos/${repo}/issues/${issue.number}/events`, "--paginate"])
    ).filter((e) => e.event === "closed");
    const last = events.at(-1);
    const closer = last?.actor?.login ?? "";
    if (isOffender({ closer, issue, viaCommit: Boolean(last?.commit_id) })) {
      offenders.push({ closer, number: issue.number, title: issue.title, url: issue.url });
    }
  }
  if (reopen) {
    for (const o of offenders) {
      gh(["issue", "reopen", String(o.number), "--repo", repo, "--comment", REOPEN_NOTE]);
    }
  }
  return offenders;
}

function parseArgs(argv) {
  const opts = { days: DEFAULT_DAYS, repo: DEFAULT_REPO, reopen: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--reopen") opts.reopen = true;
    else if (argv[i] === "--days") opts.days = Number(argv[++i]);
    else if (argv[i] === "--repo") opts.repo = argv[++i];
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!(Number.isFinite(opts.days) && opts.days > 0)) throw new Error("--days must be positive");
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const offenders = sweep(opts);
    if (offenders.length === 0) {
      console.log(`close-evidence: no manual closes without evidence in ${opts.days} days`);
    } else {
      console.log(`close-evidence: ${offenders.length} close(s) without evidence${opts.reopen ? " (reopened)" : ""}`);
      for (const o of offenders) console.log(`  #${o.number} closed by ${o.closer || "unknown"}: ${o.title} ${o.url}`);
    }
    process.exit(offenders.length > 0 && !opts.reopen ? 1 : 0);
  } catch (error) {
    console.error(`close-evidence: ${error.message}`);
    process.exit(2);
  }
}
