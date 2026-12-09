#!/usr/bin/env node
// Cheap guardrails a builder runs before every push (#3144).
//
//   node scripts/guardrails/fast.mjs [--base <ref>] [--all] [--dry-run]
//
// Five generated-doc and budget checks used to fail only in CI, and each cost
// a full CI round: docs/env-reference.md out of date (#3131), an ADR citation
// with no record (#3113), a missing portfolio map row (#3116) and the Codex
// instruction budget (#3112, #3119). This runs the same checks CI runs, only
// the ones the branch diff touches, in a few seconds.
//
// It reuses the existing checks (their scripts and guardrail tests) and keeps
// no rules of its own: this file only maps changed paths to the check that
// reads them. The diff is the working tree against the merge base with
// origin/dev, plus untracked files. When the diff cannot be computed every
// check runs.

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
const DEFAULT_BASE = "origin/dev";
const TAIL_LINES = 40;
const NEWLINE = /\r?\n/u;

const ENV_SOURCE =
  /^(apps\/api\/fastapi\/src\/.+\.py|apps\/(web|pwa)\/[^/]+\/(src\/lib\/|src\/)?env\.ts|docs\/env(-reference)?\.md|scripts\/docs\/env[^/]*)$/u;
const ADR_SOURCE = /(^docs\/|\.md$)/u;
const ROUTES_SOURCE =
  /^(apps\/api\/fastapi\/openapi\.json|docs\/api\/routes\.md|scripts\/api\/)/u;
const PORTFOLIO_SOURCE =
  /^(docs\/portfolio\/|README\.md$|AGENTS\.md$|docs\/technical-overview\.md$|docs\/quality-score\.md$|docs\/strategy\/|docs\/exec-plans\/|docs\/adr\/0009-)/u;
const AGENT_CONFIG_SOURCE =
  /(^|\/)AGENTS\.md$|^(\.claude\/|\.codex\/|\.agents\/|docs\/agents\/|skills-lock\.json$)/u;

/**
 * One entry per check: `triggers(change)` says whether the diff touches what
 * the check reads, `command` is the exact command CI-side tooling already runs.
 * `change` is `{ paths, structural }`: every changed path, and the paths that
 * were added, deleted, renamed or are untracked (a new surface needs a row).
 */
export const CHECKS = [
  {
    id: "env-reference",
    why: "docs/env-reference.md",
    triggers: ({ paths }) => paths.some((path) => ENV_SOURCE.test(path)),
    command: ["node", ["scripts/docs/env-reference.mjs", "--check"]],
  },
  {
    id: "adr-index",
    why: "ADR citations and index",
    triggers: ({ paths }) => paths.some((path) => ADR_SOURCE.test(path)),
    command: ["node", ["--test", "scripts/guardrails/adr-index.test.mjs"]],
  },
  {
    id: "api-routes",
    why: "docs/api/routes.md",
    triggers: ({ paths }) => paths.some((path) => ROUTES_SOURCE.test(path)),
    command: ["node", ["scripts/api/generate-route-index.mjs", "--check"]],
  },
  {
    id: "portfolio-map",
    why: "docs/portfolio delivery map",
    triggers: ({ paths, structural }) =>
      structural.length > 0 ||
      paths.some((path) => PORTFOLIO_SOURCE.test(path)),
    command: ["node", ["scripts/docs/check-portfolio-coverage.mjs"]],
  },
  {
    id: "agent-config",
    why: "AGENTS.md chain and the Codex byte budget",
    triggers: ({ paths }) =>
      paths.some((path) => AGENT_CONFIG_SOURCE.test(path)),
    command: [
      "node",
      ["--test", "scripts/guardrails/check-agent-config.test.mjs"],
    ],
  },
  {
    id: "blast-radius",
    why: "committed range against the merge base",
    // Any committed change; skipped when there is nothing committed yet.
    triggers: ({ committed }) => committed,
    command: ({ mergeBase }) => [
      "node",
      [
        "scripts/guardrails/check-blast-radius.mjs",
        "--base",
        mergeBase,
        "--head",
        "HEAD",
      ],
    ],
  },
];

const git = (args, cwd) =>
  spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

const splitZ = (text) => text.split("\0").filter(Boolean);

/**
 * The branch diff: `{ mergeBase, paths, structural, committed }`, or `null`
 * when it cannot be computed (no such base, no git).
 */
export function branchDiff(base = DEFAULT_BASE, cwd = REPO_ROOT) {
  const mergeBase = git(["merge-base", base, "HEAD"], cwd);
  if (mergeBase.status !== 0) return null;
  const sha = mergeBase.stdout.trim();
  const status = git(["diff", "--name-status", "-z", "--no-renames", sha], cwd);
  const untracked = git(
    ["ls-files", "--others", "--exclude-standard", "-z"],
    cwd
  );
  const head = git(["rev-parse", "HEAD"], cwd);
  if (status.status !== 0 || untracked.status !== 0) return null;
  const paths = new Set();
  const structural = new Set();
  const tokens = splitZ(status.stdout);
  for (let index = 0; index < tokens.length - 1; index += 2) {
    const [code, path] = [tokens[index], tokens[index + 1]];
    paths.add(path);
    if (code !== "M") structural.add(path);
  }
  for (const path of splitZ(untracked.stdout)) {
    paths.add(path);
    structural.add(path);
  }
  return {
    mergeBase: sha,
    paths: [...paths],
    structural: [...structural],
    committed: head.stdout.trim() !== sha,
  };
}

/** The checks a diff touches (every check when `change` is `null` or `all`). */
export function selectFast(change, { all = false } = {}) {
  if (all || change === null) return [...CHECKS];
  return CHECKS.filter((check) => check.triggers(change));
}

const commandOf = (check, change) =>
  typeof check.command === "function"
    ? check.command(change ?? {})
    : check.command;

/** Runs one check; `{ id, ok, seconds, output }`. */
export function runCheck(check, change, cwd = REPO_ROOT) {
  const [program, args] = commandOf(check, change);
  const started = Date.now();
  // Inside a `node --test` run a child `node --test` inherits this variable
  // and silently runs nothing; the checks must really run.
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined };
  const result = spawnSync(program, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    id: check.id,
    ok: result.status === 0,
    seconds: (Date.now() - started) / 1000,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

/** Runs the selected checks; returns every result. Prints a one-line verdict each. */
export function runFast({
  base = DEFAULT_BASE,
  all = false,
  dryRun = false,
  cwd = REPO_ROOT,
  log = console.log,
} = {}) {
  const change = branchDiff(base, cwd);
  if (change === null)
    log(`guardrails:fast: cannot diff against ${base}; running every check.`);
  const selected = selectFast(change, { all });
  const skipped = CHECKS.filter((check) => !selected.includes(check));
  const results = [];
  for (const check of selected) {
    if (dryRun) {
      log(`would run ${check.id} (${check.why})`);
      continue;
    }
    const result = runCheck(check, change, cwd);
    results.push(result);
    log(
      `${result.ok ? "ok  " : "FAIL"} ${check.id} (${result.seconds.toFixed(1)}s)`
    );
    if (!result.ok)
      log(
        result.output
          .trimEnd()
          .split(NEWLINE)
          .slice(-TAIL_LINES)
          .map((line) => `     ${line}`)
          .join("\n")
      );
  }
  if (skipped.length)
    log(`not touched by this diff: ${skipped.map((c) => c.id).join(", ")}`);
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const baseIndex = args.indexOf("--base");
  const known = new Set(["--all", "--dry-run", "--base"]);
  const unknown = args.filter(
    (arg, index) =>
      !(known.has(arg) || (baseIndex !== -1 && index === baseIndex + 1))
  );
  if (unknown.length || (baseIndex !== -1 && !args[baseIndex + 1])) {
    console.error(
      "Usage: node scripts/guardrails/fast.mjs [--base <ref>] [--all] [--dry-run]"
    );
    process.exit(2);
  }
  const started = Date.now();
  const results = runFast({
    base: baseIndex === -1 ? DEFAULT_BASE : args[baseIndex + 1],
    all: args.includes("--all"),
    dryRun: args.includes("--dry-run"),
  });
  const failed = results.filter((result) => !result.ok);
  console.log(
    failed.length
      ? `guardrails:fast failed: ${failed.map((r) => r.id).join(", ")}. CI would fail the same way.`
      : `guardrails:fast passed in ${((Date.now() - started) / 1000).toFixed(1)}s.`
  );
  process.exit(failed.length ? 1 : 0);
}
