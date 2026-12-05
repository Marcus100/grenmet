#!/usr/bin/env node
// Is this pull request into dev ready to merge, and (with --merge) merge it.
// One command for the pipeline the coordinator typed by hand: head, merge
// state, risk label, check counts, the Security review line, inline review
// comments on the head, owner-merge and agent-rules paths, one verdict line.
//
// Usage: node scripts/agents/land.mjs <pr> [--merge] [--json] [--repo owner/name]
//
// Read-only unless --merge is given. --merge merges only on READY, with
// `gh pr merge <pr> --repo <repo> --merge --match-head-commit <full head sha>`,
// then re-reads the PR and prints `MERGED <time>`. It never merges a PR that
// touches an owner-merge path, never arms auto-merge and never merges into
// anything but dev. Every GitHub call goes through `gh`.
//
// Exit codes: 0 READY (or MERGED), 1 BLOCKED, 2 usage or GitHub read error,
//             3 OWNER-MERGE, 4 WAIT, 5 a merge was tried and is not confirmed.
//
// Rules it reuses instead of copying: the staging gate's `hasSecurityReview`
// (scripts/ops/promote-staging.mjs), the merge hook's own path lists and
// review-line check (.claude/hooks/block-dangerous-git.mjs, read-only), and
// the review gate's risk-label and path classification
// (scripts/agents/review-gate.mjs). It does not read review records or
// CodeRabbit severities: `review-gate.mjs` remains the full gate.

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  findBlockedPattern,
  lookupMergeFiles,
  missingReviewLines,
} from "../../.claude/hooks/block-dangerous-git.mjs";
import { riskTier } from "../guardrails/risk-tier.mjs";
import { hasSecurityReview } from "../ops/promote-staging.mjs";
import {
  checkRiskTier,
  classifyPath,
  riskLabel,
  stripComments,
} from "./review-gate.mjs";

export const DEFAULT_REPO = "Marcus100/grenmet";
export const EXIT = {
  BLOCKED: 1,
  MERGE_UNCONFIRMED: 5,
  OWNER_MERGE: 3,
  READY: 0,
  USAGE: 2,
  WAIT: 4,
};
// Agents merge into dev only; the owner merges staging and main.
const BASE = "dev";
const PULL_FIELDS =
  "number,title,state,isDraft,baseRefName,headRefOid,mergeStateStatus,labels,body,changedFiles,mergedAt";
const CHECK_FIELDS = "name,state,bucket,workflow";
const GH_TIMEOUT_MS = 60_000;
const GH_MAX_BUFFER = 64 * 1024 * 1024;
// GitHub works out a PR's merge state on first request and answers UNKNOWN
// until it has; ask again a few times before reporting that.
const MERGE_STATE_RETRIES = 3;
const MERGE_STATE_PAUSE_MS = 2000;
const FULL_SHA = /^[0-9a-f]{40}$/iu;
const PR_NUMBER = /^[1-9]\d*$/u;
const REPO_SLUG = /^[\w.-]+\/[\w.-]+$/u;
const NO_CHECKS = /no checks reported/iu;
// Any line that starts a Security review statement, valid or not.
const REVIEW_LINE_START = /^[ \t]*security review:/iu;
const NAMED_REVIEW = /\(([^(),\n]+),\s*([0-9a-f]{40})\)/iu;
const LINE_BREAK = /\r?\n/u;
// GitHub merge states that do not stop a merge by themselves.
const MERGEABLE_STATES = new Set(["CLEAN", "HAS_HOOKS", "UNSTABLE"]);
const FAILED_STATES = new Set([
  "ACTION_REQUIRED",
  "ERROR",
  "FAILURE",
  "STARTUP_FAILURE",
  "TIMED_OUT",
]);
const SKIPPED_STATES = new Set(["NEUTRAL", "SKIPPED"]);
const BUCKETS = ["pass", "fail", "cancel", "pending", "skipping"];
// How much untrusted text (titles, comment lines, names) one line may print.
const TEXT_LIMIT = 120;
const REVIEW_LINE_LIMIT = 200;
const NAMES_SHOWN = 12;
const COMMENTS_SHOWN = 20;
const PATHS_SHOWN = 10;
const LABEL_WIDTH = 10;
// Control characters and the Unicode bidirectional overrides, which could
// redraw the terminal or reorder what a reader sees.
const LAST_CONTROL = 0x1f;
const DELETE = 0x7f;
const LAST_C1 = 0x9f;
const BIDI_RANGES = [
  [0x20_2a, 0x20_2e],
  [0x20_66, 0x20_69],
];

function unsafeCode(code) {
  return (
    code <= LAST_CONTROL ||
    (code >= DELETE && code <= LAST_C1) ||
    BIDI_RANGES.some(([from, to]) => code >= from && code <= to)
  );
}

/** Untrusted text made safe for one terminal line: no control characters. */
export function clean(text, limit = TEXT_LIMIT) {
  const safe = [...String(text ?? "")]
    .map((char) => (unsafeCode(char.codePointAt(0)) ? " " : char))
    .join("")
    .trim();
  return safe.length > limit ? `${safe.slice(0, limit - 1)}…` : safe;
}

/** Runs `gh`; tests pass their own runner with the same shape. */
export function defaultGh(args, { input } = {}) {
  const result = spawnSync("gh", args, {
    encoding: "utf8",
    input,
    maxBuffer: GH_MAX_BUFFER,
    timeout: GH_TIMEOUT_MS,
  });
  return {
    status: result.status ?? 1,
    stderr: result.stderr ?? "",
    stdout: result.stdout ?? "",
  };
}

function firstLine(text) {
  return clean(String(text ?? "").split(LINE_BREAK)[0]);
}

function ghJson(gh, args, what) {
  const result = gh(args);
  if (result.status !== 0)
    throw new Error(`${what} failed: ${firstLine(result.stderr)}`);
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error(`${what} did not return JSON`);
  }
}

export function parseArgs(argv) {
  const options = { json: false, merge: false, repo: DEFAULT_REPO };
  let number;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--merge") options.merge = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--repo") options.repo = argv[++index] ?? "";
    else if (number === undefined && PR_NUMBER.test(arg)) number = Number(arg);
    else throw new Error(`unexpected argument '${clean(arg)}'`);
  }
  if (number === undefined) throw new Error("a pull request number is needed");
  if (!REPO_SLUG.test(options.repo)) throw new Error("--repo takes owner/name");
  return { ...options, number };
}

function loadChecks(gh, number, repo) {
  const result = gh([
    "pr",
    "checks",
    String(number),
    "--repo",
    repo,
    "--json",
    CHECK_FIELDS,
  ]);
  // `gh pr checks` exits non-zero for failing or pending checks on some
  // versions and still prints the list, so the output decides, not the code.
  try {
    const checks = JSON.parse(result.stdout);
    if (Array.isArray(checks)) return checks;
  } catch {
    // Not JSON: handled below.
  }
  if (NO_CHECKS.test(result.stderr)) return [];
  throw new Error(`gh pr checks failed: ${firstLine(result.stderr)}`);
}

/** Blocks this process for a moment; tests pass a no-op. */
function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function readPull(gh, target, wait) {
  const read = () =>
    ghJson(gh, ["pr", "view", ...target, "--json", PULL_FIELDS], "gh pr view");
  let pull = read();
  for (
    let attempt = 0;
    attempt < MERGE_STATE_RETRIES &&
    pull.state === "OPEN" &&
    pull.mergeStateStatus === "UNKNOWN";
    attempt++
  ) {
    wait(MERGE_STATE_PAUSE_MS);
    pull = read();
  }
  return pull;
}

/** Everything the report needs, read once for one PR. */
export function loadPull(number, repo, gh = defaultGh, wait = pause) {
  const target = [String(number), "--repo", repo];
  const pull = readPull(gh, target, wait);
  const comments = ghJson(
    gh,
    [
      "api",
      `repos/${repo}/pulls/${number}/comments?per_page=100`,
      "--paginate",
      "--slurp",
    ],
    "reading the inline review comments"
  ).flat();
  return {
    checks: loadChecks(gh, number, repo),
    comments,
    // The hook's own reader: the complete list, with the old name of a
    // renamed file, or null when GitHub cannot give all of it.
    files: lookupMergeFiles(target, (_command, args) => gh(args)),
    pull,
  };
}

function bucketOf(check) {
  if (BUCKETS.includes(check.bucket)) return check.bucket;
  const state = String(check.state ?? "").toUpperCase();
  if (state === "SUCCESS") return "pass";
  if (state === "CANCELLED") return "cancel";
  if (FAILED_STATES.has(state)) return "fail";
  return SKIPPED_STATES.has(state) ? "skipping" : "pending";
}

/**
 * Check counts by state, and the names that fail or still run. A cancelled
 * run counts as failing unless the same check of the same workflow also has
 * a run that was not cancelled: a new push or label event cancels the run
 * before it and starts another, and only the newer one says anything.
 */
export function summariseChecks(checks) {
  const counts = Object.fromEntries(BUCKETS.map((bucket) => [bucket, 0]));
  const names = { cancel: [], fail: [], pending: [] };
  const key = (check) => `${check.workflow ?? ""}\n${check.name}`;
  const rerun = new Set(
    checks.filter((check) => bucketOf(check) !== "cancel").map(key)
  );
  for (const check of checks) {
    const bucket = bucketOf(check);
    counts[bucket]++;
    if (bucket === "cancel" && rerun.has(key(check))) continue;
    if (bucket in names) names[bucket].push(clean(check.name));
  }
  const unique = (list) => [...new Set(list)].sort();
  return {
    counts,
    failing: unique([...names.fail, ...names.cancel]),
    pending: unique(names.pending),
    total: checks.length,
  };
}

/**
 * The Security review line for this head. `present` needs the staging gate's
 * rule (`hasSecurityReview`) and the merge hook's stricter form
 * (`missingReviewLines`) to both accept it; HTML comments do not count.
 */
export function reviewLineState(body, head) {
  const text = stripComments(String(body ?? ""));
  const lines = text
    .split(LINE_BREAK)
    .filter((line) => REVIEW_LINE_START.test(line))
    .map((line) => line.trim());
  const named = lines.map((line) => ({
    line,
    match: NAMED_REVIEW.exec(line),
  }));
  const wanted = String(head ?? "").toLowerCase();
  const forHead = named.find(
    ({ match }) => match?.[2].toLowerCase() === wanted
  );
  const stagingGate = hasSecurityReview(text, head);
  const mergeHook = missingReviewLines(text, head).length === 0;
  return {
    line: forHead ? clean(forHead.line, REVIEW_LINE_LIMIT) : null,
    lines: lines.length,
    mergeHook,
    present: stagingGate && mergeHook,
    reviewer: forHead ? clean(forHead.match[1]) : null,
    stagingGate,
    staleHeads: [
      ...new Set(
        named
          .map(({ match }) => match?.[2].toLowerCase())
          .filter((sha) => sha !== undefined && sha !== wanted)
      ),
    ],
  };
}

function reviewProblem(review, head) {
  if (review.present) return null;
  const example = `Security review: no open findings (<reviewer>, ${head})`;
  if (review.stagingGate !== review.mergeHook)
    return `the Security review line names the head but not in the exact form both gates accept; it must read, alone on its line: ${example}`;
  if (review.staleHeads.length > 0)
    return `stale Security review line: it names ${review.staleHeads.join(", ")} but the head is ${head}; review this head, then run attest`;
  if (review.lines > 0)
    return `no valid Security review line for this head (${review.lines} such line(s) in the body, none names it in the accepted form); it must read, alone on its line: ${example}`;
  return `no Security review line for this head; after a clean review run attest to add: ${example}`;
}

/** Inline review comments made on the current head, first lines only. */
export function summariseComments(comments, head) {
  const wanted = String(head ?? "").toLowerCase();
  const onHead = comments.filter(
    (comment) => String(comment.original_commit_id).toLowerCase() === wanted
  );
  const top = onHead.filter((comment) => !comment.in_reply_to_id);
  return {
    earlier: comments.length - onHead.length,
    lines: top.slice(0, COMMENTS_SHOWN).map((comment) => {
      const text = String(comment.body ?? "")
        .split(LINE_BREAK)
        .map((line) => line.trim())
        .find((line) => line.length > 0 && !line.startsWith("<!--"));
      const where = `${clean(comment.path)}:${comment.line ?? comment.original_line ?? "?"}`;
      return `${clean(comment.user?.login ?? "unknown")} ${where} ${clean(text ?? "")}`;
    }),
    onHead: top.length,
    replies: onHead.length - top.length,
  };
}

/** Changed paths the merge hook treats as owner-merge or agent rules. */
export function classifyPaths(files, head, classify = classifyPath) {
  const groups = { owner: [], refused: [], safety: [] };
  for (const path of [...new Set(files)]) {
    const kind = classify(path, head);
    if (kind === "owner") groups.owner.push(path);
    else if (kind === "agent-rules") groups.safety.push(path);
    else if (kind !== "ordinary") groups.refused.push(`${path}: ${kind}`);
  }
  return groups;
}

function stateProblems(pull) {
  const problems = [];
  if (pull.state === "MERGED")
    problems.push(`already merged at ${clean(pull.mergedAt)}`);
  else if (pull.state !== "OPEN") problems.push("the PR is closed");
  if (pull.baseRefName !== BASE)
    problems.push(
      `the base is '${clean(pull.baseRefName)}', not '${BASE}'; agents merge into dev only`
    );
  if (!FULL_SHA.test(pull.headRefOid ?? ""))
    problems.push("GitHub gave no full head sha");
  return problems;
}

function mergeStateProblems(pull) {
  const problems = [];
  if (pull.isDraft) problems.push("the PR is a draft (gh pr ready)");
  if (pull.mergeStateStatus === "DIRTY")
    problems.push("merge conflicts with dev");
  if (pull.mergeStateStatus === "BEHIND")
    problems.push("the branch is behind dev; bring dev in");
  return problems;
}

function checkProblems(checks) {
  return checks.failing.length > 0
    ? [
        `${checks.failing.length} failing check(s): ${shown(checks.failing).join(", ")}`,
      ]
    : [];
}

function shown(list, limit = NAMES_SHOWN) {
  return list.length > limit
    ? [...list.slice(0, limit), `and ${list.length - limit} more`]
    : list;
}

function waits(pull, checks) {
  const reasons = [];
  if (checks.total === 0) reasons.push("no checks reported on the head yet");
  if (checks.pending.length > 0)
    reasons.push(
      `${checks.pending.length} check(s) still running: ${shown(checks.pending).join(", ")}`
    );
  if (pull.mergeStateStatus === "UNKNOWN")
    reasons.push("GitHub is still working out the merge state");
  return reasons;
}

function riskCheck(files, labels) {
  const outcome = checkRiskTier({
    files: (files ?? []).map((filename) => ({ filename })),
    pull: { labels },
  });
  return {
    computed: files === null ? null : riskTier(files).tier,
    label: riskLabel(labels),
    problem: files !== null && outcome.status === "FAIL" ? outcome.summary : "",
    summary: files === null ? "paths unknown" : outcome.summary,
  };
}

function reviewNeed(risk, paths) {
  const why = [];
  if (risk.label === "high") why.push("risk:high");
  else if (risk.computed === "high") why.push("paths say risk:high");
  if (paths.safety.length > 0) why.push("agent-rules paths");
  return why;
}

/** The merge hook's own answer for the exact command --merge would run. */
function hookRefusal(pull, files, repo, find) {
  const hit = find(mergeArgs(pull.number, repo, pull.headRefOid).join(" "), {
    lookupBase: () => pull.baseRefName,
    lookupBody: () => String(pull.body ?? ""),
    lookupFiles: () => files,
    lookupHead: () => pull.headRefOid,
  });
  return hit === undefined ? null : `the merge hook refuses: ${String(hit)}`;
}

function mergeArgs(number, repo, head) {
  return [
    "gh",
    "pr",
    "merge",
    String(number),
    "--repo",
    repo,
    "--merge",
    "--match-head-commit",
    head,
  ];
}

function decide({ hard, owner, problems, waiting, lastChecks }) {
  if (hard.length > 0) return ["BLOCKED", hard.join("; ")];
  if (owner.length > 0)
    return ["OWNER-MERGE", shown(owner, PATHS_SHOWN).join(", ")];
  if (problems.length > 0) return ["BLOCKED", problems.join("; ")];
  if (waiting.length > 0) return ["WAIT", waiting.join("; ")];
  const late = lastChecks();
  return late ? ["BLOCKED", late] : ["READY", ""];
}

const VERDICT_EXIT = {
  BLOCKED: EXIT.BLOCKED,
  "OWNER-MERGE": EXIT.OWNER_MERGE,
  READY: EXIT.READY,
  WAIT: EXIT.WAIT,
};

/** One PR's data to the report and its verdict. Pure: no GitHub calls. */
export function evaluate(
  { pull, checks: rawChecks, comments, files },
  { repo = DEFAULT_REPO, find = findBlockedPattern } = {}
) {
  const head = pull.headRefOid;
  const checks = summariseChecks(rawChecks);
  const paths = classifyPaths(files ?? [], head);
  const risk = riskCheck(files, pull.labels ?? []);
  const review = reviewLineState(pull.body, head);
  const needed = reviewNeed(risk, paths);
  const problems = [
    ...mergeStateProblems(pull),
    ...(files === null
      ? ["the changed-file list is unavailable or incomplete"]
      : []),
    ...paths.refused.map((entry) => `the merge hook refuses ${entry}`),
    ...checkProblems(checks),
    ...(risk.problem ? [risk.problem] : []),
    ...(needed.length > 0 ? [reviewProblem(review, head)] : []),
  ].filter(Boolean);
  const waiting = waits(pull, checks);
  const [kind, reason] = decide({
    hard: stateProblems(pull),
    lastChecks: () =>
      MERGEABLE_STATES.has(pull.mergeStateStatus)
        ? hookRefusal(pull, files, repo, find)
        : `GitHub reports merge state ${clean(pull.mergeStateStatus)} (a required check or rule is not met)`,
    owner: paths.owner,
    problems,
    waiting,
  });
  return {
    also: kind === "OWNER-MERGE" ? [...problems, ...waiting] : [],
    base: pull.baseRefName,
    checks,
    comments: summariseComments(comments, head),
    draft: pull.isDraft === true,
    exitCode: VERDICT_EXIT[kind],
    head,
    mergeState: pull.mergeStateStatus,
    number: pull.number,
    paths: { owner: paths.owner, safety: paths.safety, known: files !== null },
    repo,
    review: { ...review, neededFor: needed },
    risk,
    state: pull.state,
    title: clean(pull.title),
    verdict: reason ? `${kind}: ${reason}` : kind,
    verdictKind: kind,
  };
}

const row = (label, text) => `${`${label}:`.padEnd(LABEL_WIDTH)}${text}`;
const more = (text) => `${" ".repeat(LABEL_WIDTH)}${text}`;

function checkLines(checks) {
  const counts = BUCKETS.filter((bucket) => checks.counts[bucket] > 0).map(
    (bucket) => `${checks.counts[bucket]} ${bucket}`
  );
  const lines = [
    row(
      "Checks",
      checks.total === 0
        ? "none reported"
        : `${counts.join(", ")} (${checks.total} total)`
    ),
  ];
  if (checks.failing.length > 0)
    lines.push(more(`failing: ${shown(checks.failing).join(", ")}`));
  if (checks.pending.length > 0)
    lines.push(more(`pending: ${shown(checks.pending).join(", ")}`));
  return lines;
}

function reviewLines(review) {
  const need =
    review.neededFor.length > 0
      ? `needed (${review.neededFor.join(", ")})`
      : "not needed";
  let found = "no line in the body";
  if (review.present) found = `line names the head (${review.reviewer})`;
  else if (review.staleHeads.length > 0)
    found = `line is STALE, names ${review.staleHeads.join(", ")}`;
  else if (review.lines > 0) found = "line present but not valid for the head";
  const lines = [row("Review", `${need}; ${found}`)];
  if (review.line) lines.push(more(review.line));
  return lines;
}

function commentLines(comments) {
  const extra = [
    comments.replies > 0 ? `${comments.replies} replies` : "",
    comments.earlier > 0 ? `${comments.earlier} on earlier heads` : "",
  ].filter(Boolean);
  const lines = [
    row(
      "Comments",
      `${comments.onHead} inline on this head${extra.length > 0 ? ` (${extra.join(", ")})` : ""}`
    ),
    ...comments.lines.map((line) => more(`- ${line}`)),
  ];
  if (comments.onHead > comments.lines.length)
    lines.push(more(`and ${comments.onHead - comments.lines.length} more`));
  return lines;
}

function pathLines(paths) {
  if (!paths.known) return [row("Paths", "changed-file list unavailable")];
  if (paths.owner.length + paths.safety.length === 0)
    return [row("Paths", "no owner-merge or agent-rules paths")];
  const lines = [];
  if (paths.owner.length > 0)
    lines.push(
      `owner-merge: ${shown(
        paths.owner.map((path) => clean(path)),
        PATHS_SHOWN
      ).join(", ")}`
    );
  if (paths.safety.length > 0)
    lines.push(
      `agent rules (need the review line): ${shown(
        paths.safety.map((path) => clean(path)),
        PATHS_SHOWN
      ).join(", ")}`
    );
  return [row("Paths", lines[0]), ...lines.slice(1).map(more)];
}

/** The report as text; the last line is the verdict. */
export function render(report) {
  return [
    `land PR #${report.number} (${report.repo})`,
    row("Title", report.title),
    row("Base", clean(report.base)),
    row("Head", clean(report.head)),
    row(
      "State",
      `${clean(report.state)}${report.draft ? " (draft)" : ""}, merge state ${clean(report.mergeState)}`
    ),
    row("Risk", report.risk.summary),
    ...checkLines(report.checks),
    ...reviewLines(report.review),
    ...commentLines(report.comments),
    ...pathLines(report.paths),
    ...(report.also.length > 0 ? [row("Also", report.also.join("; "))] : []),
    report.verdict,
  ].join("\n");
}

/** Merges a READY PR pinned to its head, then confirms it from GitHub. */
export function merge(report, gh = defaultGh) {
  const [, ...args] = mergeArgs(report.number, report.repo, report.head);
  const result = gh(args);
  if (result.status !== 0)
    return {
      exitCode: EXIT.MERGE_UNCONFIRMED,
      line: `MERGE FAILED: ${firstLine(result.stderr) || "gh pr merge exited non-zero"}`,
    };
  let after;
  try {
    after = ghJson(
      gh,
      [
        "pr",
        "view",
        String(report.number),
        "--repo",
        report.repo,
        "--json",
        "state,mergedAt",
      ],
      "gh pr view"
    );
  } catch (error) {
    return {
      exitCode: EXIT.MERGE_UNCONFIRMED,
      line: `NOT CONFIRMED: ${error.message}; check the PR by hand`,
    };
  }
  return after.state === "MERGED"
    ? { exitCode: EXIT.READY, line: `MERGED ${clean(after.mergedAt)}` }
    : {
        exitCode: EXIT.MERGE_UNCONFIRMED,
        line: `NOT MERGED: the PR state is ${clean(after.state)} after the merge command`,
      };
}

export function run(
  argv,
  { gh = defaultGh, log = console.log, wait = pause } = {}
) {
  const options = parseArgs(argv);
  const report = evaluate(loadPull(options.number, options.repo, gh, wait), {
    repo: options.repo,
  });
  let outcome = null;
  if (options.merge)
    outcome =
      report.verdictKind === "READY"
        ? merge(report, gh)
        : {
            exitCode: report.exitCode,
            line: "REFUSED: --merge only merges a READY pull request; nothing was changed",
          };
  if (options.json)
    log(JSON.stringify({ ...report, merge: outcome?.line ?? null }, null, 2));
  else log([render(report), ...(outcome ? [outcome.line] : [])].join("\n"));
  return outcome?.exitCode ?? report.exitCode;
}

/** True when this file is the entry point, also when run through a symlink. */
function invokedDirectly() {
  try {
    return (
      realpathSync(process.argv[1] ?? "") ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(`land: ${error instanceof Error ? error.message : error}`);
    console.error(
      "Usage: node scripts/agents/land.mjs <pr> [--merge] [--json] [--repo owner/name]"
    );
    process.exitCode = EXIT.USAGE;
  }
}
