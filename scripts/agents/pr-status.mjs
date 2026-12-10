#!/usr/bin/env node
// One line per pull request: state, merge state, head, check counts and the
// CodeRabbit comments on the current head. Read-only.
//
// Usage: node scripts/agents/pr-status.mjs <pr> [<pr>...] [--repo owner/name]

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkResult } from "./pr-queue.mjs";
import { GRENMET_REPO } from "../lib/repo.mjs";

const DEFAULT_REPO = GRENMET_REPO;
const SHORT = 7;
const BOT = "coderabbitai[bot]";

export function defaultGh(args) {
  const done = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 26 });
  return { status: done.status ?? 1, stdout: done.stdout ?? "" };
}

export function parseArgs(argv) {
  const out = { numbers: [], repo: DEFAULT_REPO };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--repo") out.repo = argv[++i];
    else if (/^#?\d+$/u.test(argv[i])) out.numbers.push(argv[i].replace("#", ""));
    else return { error: `unknown argument ${argv[i]}` };
  }
  if (out.numbers.length === 0 || !out.repo) return { error: "usage: pr-status.mjs <pr>... [--repo owner/name]" };
  return out;
}

export function countChecks(rollup) {
  const counts = { fail: 0, pass: 0, pending: 0 };
  for (const check of rollup ?? []) {
    const result = checkResult(check);
    if (result in counts) counts[result] += 1;
  }
  return counts;
}

export function statusLine(gh, repo, number) {
  const view = gh([
    "pr", "view", number, "--repo", repo, "--json",
    "state,mergeStateStatus,headRefOid,statusCheckRollup",
  ]);
  if (view.status !== 0) return `#${number} unreadable`;
  let pr;
  try {
    pr = JSON.parse(view.stdout);
  } catch {
    return `#${number} unreadable`;
  }
  const comments = gh([
    "api", `repos/${repo}/pulls/${number}/comments`, "--paginate", "--jq",
    '.[] | "\\(.user.login) \\(.commit_id)"',
  ]);
  const head = pr.headRefOid ?? "";
  const rabbit =
    comments.status === 0
      ? String(
          comments.stdout
            .split("\n")
            .filter((line) => line === `${BOT} ${head}`).length
        )
      : "?";
  const c = countChecks(pr.statusCheckRollup);
  return `#${number} ${pr.state} ${pr.mergeStateStatus} ${head.slice(0, SHORT)} pass=${c.pass} pending=${c.pending} fail=${c.fail} coderabbit=${rabbit}`;
}

export function run(argv, gh = defaultGh, out = (line) => console.log(line)) {
  const args = parseArgs(argv);
  if (args.error) {
    console.error(args.error);
    return 2;
  }
  for (const number of args.numbers) out(statusLine(gh, args.repo, number));
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exit(run(process.argv.slice(2)));
