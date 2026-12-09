#!/usr/bin/env node
// Closes the issues that work landing on dev says it closes (see
// closing-issues.mjs). An issue that is already closed, does not exist or is
// really a pull request is skipped with a notice and the rest carry on (#2742).
// Only a real API failure makes the run exit non-zero.
// Usage: node scripts/ci/close-issues-on-dev.mjs <event.json>
// Env: GH_REPO (owner/name), SERVER (https://github.com), GH_TOKEN for gh.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { issuesForEvent } from "./closing-issues.mjs";

const NOT_FOUND = /\b(?:404|Not Found|Could not resolve)\b/iu;

/** Runs gh; returns { status, stdout, stderr }. */
export function runGh(args) {
  const result = spawnSync("gh", args, { encoding: "utf8" });
  return {
    status: result.status ?? 1,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
  };
}

/** Looks one issue up: { kind: "open" | "closed" | "missing" | "pull" | "error" }. */
export function lookup(gh, repo, issue) {
  const res = gh(["api", `repos/${repo}/issues/${issue}`]);
  if (res.status !== 0) {
    return NOT_FOUND.test(`${res.stderr}${res.stdout}`)
      ? { kind: "missing" }
      : { kind: "error", detail: res.stderr.trim() };
  }
  let data;
  try {
    data = JSON.parse(res.stdout);
  } catch {
    return { kind: "error", detail: "unreadable API response" };
  }
  if (data.pull_request) return { kind: "pull" };
  return { kind: data.state === "open" ? "open" : "closed" };
}

/** Handles every entry; returns the number of real failures. */
export function closeAll(entries, { gh, repo, server, log = console }) {
  let failures = 0;
  for (const { issue, pr, sha } of entries) {
    const found = lookup(gh, repo, issue);
    if (found.kind === "error") {
      log.log(`::error::Could not read #${issue}: ${found.detail}`);
      failures += 1;
      continue;
    }
    if (found.kind !== "open") {
      const why = {
        closed: "already closed",
        missing: "not found",
        pull: "a pull request, not an issue",
      }[found.kind];
      log.log(`::notice::#${issue}: ${why}, skipped`);
      continue;
    }
    const url = `${server}/${repo}/commit/${sha}`;
    const source = pr ? `pull request #${pr} (merged as ${url})` : url;
    const closed = gh([
      "issue",
      "close",
      String(issue),
      "--repo",
      repo,
      "--comment",
      `Closed by ${source} on \`dev\`. It reaches staging and main through the normal promotion flow.`,
    ]);
    if (closed.status === 0) continue;
    // Another run may have closed it between the lookup and the close.
    if (lookup(gh, repo, issue).kind === "closed") {
      log.log(`::notice::#${issue}: closed meanwhile, skipped`);
      continue;
    }
    log.log(`::error::Could not close #${issue}: ${closed.stderr.trim()}`);
    failures += 1;
  }
  return failures;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const event = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const failures = closeAll(issuesForEvent(event), {
    gh: runGh,
    repo: process.env.GH_REPO,
    server: process.env.SERVER ?? "https://github.com",
  });
  process.exit(failures === 0 ? 0 : 1);
}
