#!/usr/bin/env node
// Classifies a change as low, standard or high risk from its paths, so
// unattended agent PRs can be routed: high always needs a human reviewer.
// Usage: node scripts/guardrails/risk-tier.mjs --staged | --base <ref> [--head <ref>]
//        | --pr-files <json> [--expected <count>]
// --pr-files reads `gh api --paginate --slurp repos/<repo>/pulls/<n>/files`
// output (the Labeler workflow, which never checks out or runs the PR's
// code). --expected is the PR's changed_files: a shorter list is high.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Security, data, delivery, enforcement and dependency surfaces. Order is
// irrelevant. Keep in step with the enforcement group in
// docs/agents/workflow.md (Merging into dev).
const HIGH = [
  [/^apps\/api\/fastapi\/src\/auth\//u, "API auth"],
  // Money, access and outbound-delivery domains (docs/security.md, the
  // security-reviewer brief): payments, billing and subscriptions move
  // money; organisations holds membership, grants and API keys; webhooks
  // verify signatures; webhooks_out and push send to outside endpoints;
  // storage handles uploads.
  [
    /^apps\/api\/fastapi\/src\/(?:payments|billing|subscriptions|organisations|webhooks|webhooks_out|push|storage)\//u,
    "money, access or delivery domain",
  ],
  [
    /^apps\/api\/fastapi\/src\/(?:dependencies|turnstile|rate_limit|idempotency)\.py$/u,
    "API security module",
  ],
  [/(?:^|\/)permissions\.py$/u, "permission catalogue"],
  [/^apps\/api\/fastapi\/alembic\/versions\//u, "main DB migration"],
  [/^apps\/api\/fastapi\/src\/[^/]+\/migrations\//u, "domain DB migration"],
  [/^packages\/auth\//u, "shared auth package"],
  [/^apps\/web\/auth\//u, "auth app"],
  [/^\.github\//u, "CI/CD workflow"],
  [/^infra\//u, "infrastructure"],
  [
    /(?:^|\/)Dockerfile[^/]*$|(?:^|\/)docker-compose[^/]*\.ya?ml$/u,
    "container build",
  ],
  [/^\.claude\/(?:hooks|settings[^/]*\.json)|^\.codex\//u, "agent guardrail"],
  [
    /^(?:\.husky|\.devcontainer)\/|^(?:\.gitleaks\.toml|\.npmrc|\.mcp\.json|skills-lock\.json)$|(?:^|\/)CODEOWNERS$/u,
    "enforcement file",
  ],
  [
    /^scripts\/(?:agents|ci|guardrails|monitoring|ops|production|verification)\//u,
    "enforcement or delivery script",
  ],
  [
    /(?:^|\/)(?:package\.json|pyproject\.toml)$|^(?:pnpm-lock\.yaml|pnpm-workspace\.yaml|uv\.lock)$/u,
    "dependencies",
  ],
  [/^(?:turbo\.json|biome\.jsonc|tsconfig[^/]*\.json)$/u, "repo toolchain"],
];

// Changes that cannot alter runtime behaviour on their own. Skills and
// commands steer agents, so they are standard, not low.
const LOW = [
  /\.mdx?$/u,
  /^docs\//u,
  /(?:^|\/)(?:tests?|__tests__)\//u,
  /\.(?:test|spec)\.[cm]?[jt]sx?$/u,
  /(?:^|\/)test_[^/]+\.py$/u,
];
const SKILLS = /^\.claude\/(?:skills|commands)\//u;

export function riskTier(files) {
  const reasons = [];
  for (const file of files)
    for (const [pattern, reason] of HIGH)
      if (pattern.test(file)) reasons.push(`${reason}: ${file}`);
  if (reasons.length > 0) return { reasons, tier: "high" };
  if (
    files.length > 0 &&
    files.every((f) => !SKILLS.test(f) && LOW.some((p) => p.test(f)))
  )
    return { reasons: ["docs and tests only"], tier: "low" };
  return { reasons: [], tier: "standard" };
}

const hasControlCharacter = (name) =>
  [...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

/** Names and count from the pulls/{n}/files API (pages, or one page). */
export function prFiles(pages) {
  const entries = (Array.isArray(pages) ? pages : [])
    .flatMap((page) => (Array.isArray(page) ? page : [page]))
    .filter((entry) => entry && typeof entry === "object");
  const names = [];
  for (const { filename, previous_filename: previous } of entries)
    for (const name of [filename, previous])
      if (typeof name === "string" && name !== "") names.push(name);
  return { count: entries.length, names: [...new Set(names)] };
}

/**
 * The tier of a PR from its API file list. An incomplete list (the API stops
 * at 3,000 files) or a name with a control character is high, never lower.
 */
export function prRiskTier(pages, expected = 0) {
  const { count, names } = prFiles(pages);
  if (names.some(hasControlCharacter))
    return { reasons: ["a file name has a control character"], tier: "high" };
  if (count < expected)
    return {
      reasons: [`only ${count} of ${expected} changed files were listed`],
      tier: "high",
    };
  return riskTier(names);
}

/** Reasons carry PR-controlled names: escape them so logs stay one line each. */
export function printable(text) {
  return hasControlCharacter(text) ? JSON.stringify(text) : text;
}

function classify(args) {
  if (args[0] === "--pr-files") {
    const expected = args[2] === "--expected" ? Number(args[3]) : 0;
    if (!(args[1] && Number.isInteger(expected) && expected >= 0))
      throw new Error(
        "Usage: risk-tier.mjs --pr-files <json> [--expected <count>]"
      );
    return prRiskTier(JSON.parse(readFileSync(args[1], "utf8")), expected);
  }
  const range =
    args[0] === "--staged"
      ? ["--cached"]
      : [args[1], args[3] ?? "HEAD"].filter(Boolean);
  if (args[0] !== "--staged" && args[0] !== "--base")
    throw new Error(
      "Usage: risk-tier.mjs --staged | --base <ref> [--head <ref>] | --pr-files <json> [--expected <count>]"
    );
  const result = spawnSync(
    "git",
    ["diff", "--name-only", "--find-renames", ...range],
    { encoding: "utf8" }
  );
  if (result.status !== 0) throw new Error(result.stderr.trim());
  return riskTier(result.stdout.split("\n").filter(Boolean));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { reasons, tier } = classify(process.argv.slice(2));
    console.log(`risk-tier: ${tier}`);
    for (const reason of reasons.slice(0, 20))
      console.log(`  ${printable(reason)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  }
}
