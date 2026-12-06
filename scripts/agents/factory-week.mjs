#!/usr/bin/env node
// Weekly factory report from the PR run records that land-flow.mjs posts after
// each merge, plus reverts. Read-only by default: it prints the report;
// `--write` also saves it to docs/agents/factory-reports/<week>.md.
//
// Usage: node scripts/agents/factory-week.mjs [--since YYYY-MM-DD] [--repo owner/name] [--write]
//
// Reads merged PRs into dev since the date (default: seven days ago). A PR with
// no record counts as "no record": it is left out of every rate except the
// merged count, never counted as zero tokens or zero rounds. Comment text is
// data: only the fenced JSON of comments by the repository owner's account is
// parsed, and nothing in it is executed.
//
// Reverts: a merged PR titled `Revert ...` or a commit on origin/dev whose
// subject starts `Revert "` names the reverted PR by `#N` (or its own subject).

import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRecords } from "./run-record.mjs";

const DEFAULT_REPO = "Marcus100/grenmet";
const REPO_SLUG = /^[\w.-]+\/[\w.-]+$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const REVERT_TITLE = /^Revert\b/iu;
const PR_REF = /#(\d+)/gu;
const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const PERCENT = 100;
const PR_LIMIT = 500;
const GH_BUFFER = 64 * 1024 * 1024;
const ROUND_BUCKETS = ["0", "1", "2", "3+"];
const REPORT_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "docs",
  "agents",
  "factory-reports"
);

function defaultGh(args) {
  const result = spawnSync("gh", args, {
    encoding: "utf8",
    maxBuffer: GH_BUFFER,
  });
  return {
    status: result.status ?? 1,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
  };
}

function defaultGit(args) {
  const result = spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: GH_BUFFER,
  });
  return { status: result.status ?? 1, stdout: result.stdout ?? "" };
}

/** ISO week label like 2026-W49 for a date. */
export function isoWeek(date) {
  const day = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  );
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || WEEK_DAYS));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(
    ((day.getTime() - yearStart) / DAY_MS + 1) / WEEK_DAYS
  );
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function parseArgs(argv, now = new Date()) {
  const options = {
    repo: DEFAULT_REPO,
    since: new Date(now.getTime() - WEEK_DAYS * DAY_MS)
      .toISOString()
      .slice(0, 10),
    write: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--write") options.write = true;
    else if (arg === "--since") options.since = argv[++index] ?? "";
    else if (arg === "--repo") options.repo = argv[++index] ?? "";
    else throw new Error(`unexpected argument '${arg}'`);
  }
  if (!DATE.test(options.since)) throw new Error("--since takes YYYY-MM-DD");
  if (!REPO_SLUG.test(options.repo)) throw new Error("--repo takes owner/name");
  return options;
}

/** Latest valid `pr` record by a trusted login on one PR, or undefined. */
export function prRecord(pull, owner) {
  let found;
  for (const comment of pull.comments ?? []) {
    if (String(comment.author?.login).toLowerCase() !== owner) continue;
    const { records } = parseRecords(String(comment.body ?? ""));
    for (const record of records)
      if (record.kind === "pr" && record.pr === pull.number) found = record;
  }
  return found;
}

/** Tokens for one record: summed over roles; undefined when none recorded. */
export function recordTokens(record) {
  let total;
  for (const role of record.roles ?? []) {
    const value =
      role.total_tokens ??
      (role.input_tokens === undefined && role.output_tokens === undefined
        ? undefined
        : (role.input_tokens ?? 0) + (role.output_tokens ?? 0));
    if (value !== undefined) total = (total ?? 0) + value;
  }
  return total;
}

/** PR numbers named by reverts, among the given merged PR numbers. */
export function revertedPrs(pulls, subjects, merged) {
  const named = new Set();
  const collect = (text, self) => {
    for (const match of text.matchAll(PR_REF)) {
      const number = Number(match[1]);
      if (number !== self && merged.has(number)) named.add(number);
    }
  };
  for (const pull of pulls)
    if (REVERT_TITLE.test(pull.title))
      collect(`${pull.title} ${pull.body ?? ""}`, pull.number);
  for (const subject of subjects) collect(subject, -1);
  return named;
}

const rate = (part, whole) =>
  whole === 0
    ? "n/a"
    : `${Math.round((part / whole) * PERCENT)}% (${part}/${whole})`;

export function summarise(pulls, subjects, owner) {
  const reverts = pulls.filter((pull) => REVERT_TITLE.test(pull.title));
  const work = pulls.filter((pull) => !REVERT_TITLE.test(pull.title));
  const merged = new Set(work.map((pull) => pull.number));
  const reverted = revertedPrs(pulls, subjects, merged);
  const records = [];
  for (const pull of work) {
    const record = prRecord(pull, owner);
    if (record) records.push(record);
  }
  const tokens = records
    .map((record) => recordTokens(record))
    .filter((value) => value !== undefined);
  const rounds = Object.fromEntries(ROUND_BUCKETS.map((key) => [key, 0]));
  for (const record of records)
    rounds[record.ci_rounds >= 3 ? "3+" : String(record.ci_rounds)]++;
  const sum = tokens.reduce((a, b) => a + b, 0);
  return {
    browserChecked: records.filter((record) => record.browser_check).length,
    firstPass: records.filter((record) => record.review_rounds === 0).length,
    merged: work.length,
    noRecord: work.length - records.length,
    recorded: records.length,
    revertPrs: reverts.length,
    reverted: [...reverted].sort((a, b) => a - b),
    rounds,
    tokenPrs: tokens.length,
    tokensMean:
      tokens.length === 0 ? undefined : Math.round(sum / tokens.length),
  };
}

export function render(summary, { since, week }) {
  const lines = [
    `# Factory report ${week}`,
    "",
    `Merged pull requests into dev since ${since}, from the run records that land-flow posts on each PR and from reverts. A pull request with no record is left out of every rate below; it is never counted as zero.`,
    "",
    `- Merged PRs (revert PRs excluded): ${summary.merged}`,
    `- With a run record: ${summary.recorded}; no record: ${summary.noRecord}`,
    `- Cost per merged PR in tokens: ${summary.tokensMean === undefined ? "not recorded" : `${summary.tokensMean.toLocaleString("en-US")} mean over ${summary.tokenPrs} PRs`}; ${summary.merged - summary.tokenPrs} PRs had no token record`,
    `- First-pass review rate (review_rounds == 0): ${rate(summary.firstPass, summary.recorded)}`,
    `- CI rounds: ${ROUND_BUCKETS.map((key) => `${key}: ${summary.rounds[key]}`).join(", ")}`,
    `- Revert rate: ${rate(summary.reverted.length, summary.merged)}${summary.reverted.length > 0 ? ` (reverted: ${summary.reverted.map((n) => `#${n}`).join(", ")})` : ""}`,
    `- Share with a browser check: ${rate(summary.browserChecked, summary.recorded)}`,
    "",
  ];
  return lines.join("\n");
}

export function run(
  argv,
  { gh = defaultGh, git = defaultGit, now = new Date(), out = console.log } = {}
) {
  const options = parseArgs(argv, now);
  const listed = gh([
    "pr",
    "list",
    "--repo",
    options.repo,
    "--state",
    "merged",
    "--base",
    "dev",
    "--search",
    `merged:>=${options.since}`,
    "--limit",
    String(PR_LIMIT),
    "--json",
    "number,title,body,comments",
  ]);
  if (listed.status !== 0) throw new Error("gh could not list merged PRs");
  const pulls = JSON.parse(listed.stdout);
  const log = git([
    "log",
    "origin/dev",
    `--since=${options.since}`,
    '--grep=^Revert "',
    "--format=%s",
  ]);
  const subjects =
    log.status === 0 ? log.stdout.split("\n").filter(Boolean) : [];
  const owner = options.repo.split("/")[0].toLowerCase();
  const text = render(summarise(pulls, subjects, owner), {
    since: options.since,
    week: isoWeek(now),
  });
  out(text);
  if (options.write) {
    mkdirSync(REPORT_DIR, { recursive: true });
    const file = join(REPORT_DIR, `${isoWeek(now)}.md`);
    writeFileSync(file, `${text}\n`);
    out(`wrote ${file}`);
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(
      `factory-week: ${error instanceof Error ? error.message : error}`
    );
    process.exitCode = 2;
  }
}
