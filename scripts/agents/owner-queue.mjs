#!/usr/bin/env node
// Weekly owner-merge queue (#2624). Lists the open PRs into dev that change an
// owner-only path and prints, per PR: CI green, mergeable, a Security review
// line for its exact head, and the files it shares with other queued PRs. It
// then suggests a merge order that keeps overlapping PRs adjacent and puts a
// PR's stated dependency first, so the owner merges a week of changes in one
// sitting without later PRs conflicting.
//
// Report only: it never merges, never arms auto-merge and never builds a
// combined branch. The owner-only path list is not copied here; it is read
// through review-gate's classifyPath, which asks the merge hook.
//
// Usage: node scripts/agents/owner-queue.mjs [--post <issue>]
// Exit codes: 0 report printed, 2 usage or gh error.

import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { classifyPath, REPO } from "./review-gate.mjs";
import { securityReviewsFor } from "./review-lines.mjs";

const LIMIT = 200;
const FIELDS =
  "number,title,headRefOid,body,isDraft,mergeable,statusCheckRollup,files";
const PASSING = new Set(["SUCCESS", "SKIPPED", "NEUTRAL"]);
const DEPENDS = /\b(?:depends on|stacked on|based on|after)\s+#(\d+)/giu;
const DIGITS = /^\d+$/u;
const PIPE = /\|/gu;

/** One check's outcome: pass, fail or pending. */
function checkState(check) {
  if (check.__typename === "StatusContext" || check.state !== undefined) {
    if (check.state === "SUCCESS") return "pass";
    return check.state === "PENDING" || check.state === "EXPECTED"
      ? "pending"
      : "fail";
  }
  if (check.status !== "COMPLETED") return "pending";
  return PASSING.has(check.conclusion) ? "pass" : "fail";
}

/** "green", "red (n failing)", "pending" or "none" for a rollup. */
export function ciState(rollup) {
  const states = (rollup ?? []).map(checkState);
  if (states.length === 0) return "none";
  const failing = states.filter((state) => state === "fail").length;
  if (failing > 0) return `red (${failing} failing)`;
  return states.includes("pending") ? "pending" : "green";
}

/** The PR numbers this PR says it depends on. */
export function dependencies(body) {
  return [...String(body ?? "").matchAll(DEPENDS)].map((m) => Number(m[1]));
}

/** Open PRs into dev with at least one owner-only file, as plain records. */
export function collect(prs, classify = classifyPath) {
  return prs
    .map((pr) => {
      const files = (pr.files ?? []).map((file) => file.path);
      const owned = files.filter(
        (path) => classify(path, pr.headRefOid) === "owner"
      );
      return {
        ci: ciState(pr.statusCheckRollup),
        depends: dependencies(pr.body),
        draft: Boolean(pr.isDraft),
        files,
        head: pr.headRefOid,
        mergeable: pr.mergeable,
        number: pr.number,
        owned,
        review: securityReviewsFor(pr.body, pr.headRefOid).length > 0,
        title: pr.title,
      };
    })
    .filter((pr) => pr.owned.length > 0)
    .sort((a, b) => a.number - b.number);
}

/** For each PR, the other queued PRs it shares a file with. */
export function overlaps(queue) {
  const map = new Map();
  for (const pr of queue) {
    const shared = new Map();
    for (const other of queue) {
      if (other.number === pr.number) continue;
      const files = pr.files.filter((path) => other.files.includes(path));
      if (files.length > 0) shared.set(other.number, files);
    }
    map.set(pr.number, shared);
  }
  return map;
}

/**
 * Merge order: connected groups (shared files or a dependency) stay together,
 * groups go by their lowest number, and inside a group a dependency comes
 * before the PR that names it, otherwise lowest number first.
 */
export function mergeOrder(queue) {
  const byNumber = new Map(queue.map((pr) => [pr.number, pr]));
  const shared = overlaps(queue);
  const linked = (pr) => [
    ...shared.get(pr.number).keys(),
    ...pr.depends.filter((n) => byNumber.has(n)),
  ];
  const seen = new Set();
  const groups = [];
  for (const pr of queue) {
    if (seen.has(pr.number)) continue;
    const group = [];
    const todo = [pr.number];
    while (todo.length > 0) {
      const n = todo.pop();
      if (seen.has(n)) continue;
      seen.add(n);
      group.push(n);
      todo.push(...linked(byNumber.get(n)));
      for (const other of queue) {
        if (other.depends.includes(n)) todo.push(other.number);
      }
    }
    groups.push(group.sort((a, b) => a - b));
  }
  const order = [];
  for (const group of groups) {
    const placed = new Set();
    const place = (n, trail = new Set()) => {
      if (placed.has(n) || trail.has(n)) return;
      trail.add(n);
      for (const dep of byNumber.get(n).depends) {
        if (group.includes(dep)) place(dep, trail);
      }
      placed.add(n);
      order.push(n);
    };
    for (const n of group) place(n);
  }
  return order;
}

/** Why a PR is not ready to merge, or an empty list. */
export function blockers(pr) {
  const out = [];
  if (pr.draft) out.push("draft");
  if (pr.ci !== "green") out.push(`CI ${pr.ci}`);
  if (pr.mergeable !== "MERGEABLE") out.push(`mergeable: ${pr.mergeable}`);
  if (!pr.review) out.push("no Security review line for this head");
  return out;
}

const TITLE_MAX = 80;
const CONTROL = /[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029]+/gu;
const BACKTICK = /`/gu;
const BACKSLASH = /\\/gu;

/** A PR title as an inert code span: no mentions, HTML, links or table breaks. */
const cell = (text) => {
  const clean = String(text)
    .replace(CONTROL, " ")
    .replace(BACKTICK, "'")
    .replace(BACKSLASH, "/")
    .trim();
  const short =
    clean.length > TITLE_MAX ? `${clean.slice(0, TITLE_MAX - 3)}...` : clean;
  return `\`${short.replace(PIPE, "\\|")}\``;
};

/** The markdown report. */
export function render(queue, { now = new Date() } = {}) {
  const day = now.toISOString().slice(0, 10);
  if (queue.length === 0)
    return `Owner merge queue ${day}: empty. No open PR into dev touches an owner-only path.`;
  const shared = overlaps(queue);
  const order = mergeOrder(queue);
  const byNumber = new Map(queue.map((pr) => [pr.number, pr]));
  const ready = queue.filter((pr) => blockers(pr).length === 0).length;
  const lines = [
    `Owner merge queue ${day}: ${queue.length} open, ${ready} ready, ${queue.length - ready} blocked. Report only; nothing is merged.`,
    "",
    "| PR | Title | CI | Mergeable | Security review (this head) | Shares files with |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const pr of queue) {
    const others = [...shared.get(pr.number)].map(
      ([n, files]) => `#${n} (${files.length})`
    );
    lines.push(
      `| #${pr.number} | ${cell(pr.title)} | ${pr.ci} | ${pr.mergeable.toLowerCase()} | ${pr.review ? "yes" : "MISSING"} | ${others.join(", ") || "none"} |`
    );
  }
  lines.push("", "Suggested merge order (overlapping PRs adjacent, dependencies first):");
  order.forEach((n, index) => {
    const pr = byNumber.get(n);
    const problems = blockers(pr);
    const note = problems.length > 0 ? `blocked: ${problems.join("; ")}` : "ready";
    lines.push(`${index + 1}. #${n} ${cell(pr.title)} (${note})`);
  });
  lines.push(
    "",
    "After each merge, re-check the next PR in the same group: GitHub recomputes mergeable, and a conflict means that PR needs a rebase by its author."
  );
  return lines.join("\n");
}

/** Fetch the open PRs into dev. */
export function fetchPrs(repo, exec = execFileSync) {
  const text = exec(
    "gh",
    ["pr", "list", "--repo", repo, "--base", "dev", "--state", "open", "--limit", String(LIMIT), "--json", FIELDS],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  return JSON.parse(text);
}

export function parseArgs(argv) {
  const options = { post: null, repo: REPO };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--post") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      if (!DIGITS.test(value)) throw new Error("--post takes an issue number");
      options.post = value;
      i += 1;
    } else throw new Error(`unexpected argument: ${arg}`);
  }
  return options;
}

/** Run the report; returns the text. Comments only when --post is given. */
export function run(argv, exec = execFileSync, now = new Date()) {
  const options = parseArgs(argv);
  const report = render(collect(fetchPrs(options.repo, exec)), { now });
  if (options.post !== null) {
    exec(
      "gh",
      ["issue", "comment", options.post, "--repo", options.repo, "--body", report],
      { encoding: "utf8" }
    );
  }
  return report;
}

function invokedDirectly() {
  try {
    return (
      process.argv[1] !== undefined &&
      realpathSync(process.argv[1]) ===
        realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (error) {
    console.error(`owner-queue: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 2;
  }
}
