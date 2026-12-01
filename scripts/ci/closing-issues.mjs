#!/usr/bin/env node
// Lists the issues that work pushed to dev says it closes. GitHub only
// honours closing keywords on the default branch (main), so the
// close-issues-on-dev workflow uses this to close them when work lands on dev.
// It reads the pushed commit messages and the body of each pull request the
// push merged (#2163: a "Fixes #N" only in a PR body closed nothing).
// Usage: node scripts/ci/closing-issues.mjs <push-event.json>
// Env: GH_TOKEN, GH_REPO (owner/name), GITHUB_API_URL (optional).
// Prints one "<issue> <sha> [<pr>]" line per issue: commit messages win over
// PR bodies, earlier ones over later ones.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// GitHub's closing keywords, same-repository references only ("Fixes #12").
const CLOSING =
  /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+#(\d+)\b/giu;
const MERGE_SUBJECT = /^Merge pull request #\d+ from /u;

function issuesIn(text) {
  return [...String(text ?? "").matchAll(CLOSING)].map((m) => Number(m[1]));
}

/**
 * Issues closed by commit messages, then by merged PR bodies.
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

/** Pushed commits that can be a PR's merge (or squash) commit on dev. */
export function mergeCandidates(event) {
  const shas = new Set();
  for (const commit of event?.commits ?? []) {
    if (MERGE_SUBJECT.test(String(commit?.message ?? ""))) {
      shas.add(String(commit.id));
    }
  }
  if (event?.head_commit?.id) {
    shas.add(String(event.head_commit.id));
  }
  return [...shas];
}

/**
 * The PRs this push merged into dev, read from the REST API
 * (GET /repos/{repo}/commits/{sha}/pulls). A PR counts only when its merge
 * commit is the pushed commit, so an open PR that merely contains it does not.
 * A failed lookup is reported through warn and skipped; the others still count.
 */
export async function mergedPulls(event, api, warn = () => undefined) {
  const pulls = [];
  const seen = new Set();
  for (const sha of mergeCandidates(event)) {
    let listed;
    try {
      listed = await api(`commits/${sha}/pulls?per_page=100`);
    } catch (error) {
      warn(sha, error);
      continue;
    }
    for (const pr of Array.isArray(listed) ? listed : []) {
      if (
        pr?.merge_commit_sha === sha &&
        pr?.merged_at &&
        pr?.base?.ref === "dev" &&
        !seen.has(pr.number)
      ) {
        seen.add(pr.number);
        pulls.push({ body: pr.body ?? "", number: pr.number, sha });
      }
    }
  }
  return pulls;
}

function restApi(env) {
  const base = env.GITHUB_API_URL || "https://api.github.com";
  return async (path) => {
    const response = await fetch(`${base}/repos/${env.GH_REPO}/${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${env.GH_TOKEN}`,
        "x-github-api-version": "2022-11-28",
      },
    });
    if (!response.ok) {
      throw new Error(`GET ${path}: HTTP ${response.status}`);
    }
    return response.json();
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const event = JSON.parse(readFileSync(process.argv[2], "utf8"));
  // Commit messages and every PR body that was read still close their
  // issues; say which lookup failed.
  const pulls = await mergedPulls(event, restApi(process.env), (sha, error) =>
    console.error(
      `::warning::Could not read the PR merged as ${sha}: ${error instanceof Error ? error.message : error}`
    )
  );
  for (const { issue, pr, sha } of closingIssues(event.commits, pulls)) {
    console.log(pr ? `${issue} ${sha} ${pr}` : `${issue} ${sha}`);
  }
}
