#!/usr/bin/env node
// Writes the Security review line for the exact head a reviewer looked at,
// so nobody retypes it after every push (#2401, #2709).
//
// Usage: node scripts/agents/attest.mjs <pr> --reviewer <name>
//          --reviewed-head <40-char sha> [--carry-over] [--dry-run]
//          [--repo owner/name --allow-other-repo]
//
// It replaces every existing `Security review:` line in the PR body with
//   Security review: no open findings (<reviewer>, <sha>)
// alone on its line (appended when the body has none), ONLY when
// --reviewed-head equals the PR's live head. Otherwise it refuses and prints
// both shas.
//
// --carry-over moves a line that is already in the body for an earlier head
// to the live head, only when both commits have the identical tree (an empty
// commit, a reworded message): the reviewed content is byte for byte the
// same. A push that changes any file needs a new review; there is no
// path-based exception.
//
// The body is read again immediately before the write; if anyone changed it
// (or the head moved) since the first read, nothing is written. It writes
// only to Marcus100/grenmet unless --allow-other-repo is given with --repo.
//
// It never invents a review: it runs no review and reads no findings. It
// writes only the reviewer and head the caller states, and says so.
//
// Exit codes: 0 written, already current, or dry run; 1 refused;
//             2 usage or GitHub read error; 5 written but not confirmed.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  clean,
  DEFAULT_REPO,
  defaultGh,
  quotedLines,
  reviewLineState,
} from "./land.mjs";

export const EXIT = { OK: 0, REFUSED: 1, UNCONFIRMED: 5, USAGE: 2 };
// The review line is for merges into dev; staging and main are the owner's.
const BASE = "dev";
const PULL_FIELDS = "number,state,baseRefName,headRefOid,body";
const FULL_SHA = /^[0-9a-f]{40}$/iu;
const PR_NUMBER = /^[1-9]\d*$/u;
const REPO_SLUG = /^[\w.-]+\/[\w.-]+$/u;
// A role or tool name: no spaces, brackets or commas, so the line always
// matches both the staging gate's and the merge hook's pattern.
const REVIEWER = /^[A-Za-z0-9][\w.-]{0,63}$/u;
const REVIEW_LINE_START = /^[ \t]*security review:/iu;
const LINE_WITH_ENDING = /[^\n]*\n|[^\n]+$/gu;
const LINE_ENDING = /\r?\n$/u;
const VALUE_FLAGS = new Map([
  ["--repo", "repo"],
  ["--reviewed-head", "reviewedHead"],
  ["--reviewer", "reviewer"],
]);
const SWITCHES = new Map([
  ["--allow-other-repo", "allowOtherRepo"],
  ["--carry-over", "carryOver"],
  ["--dry-run", "dryRun"],
]);
const USAGE =
  "Usage: node scripts/agents/attest.mjs <pr> --reviewer <name> --reviewed-head <40-char sha> [--carry-over] [--dry-run] [--repo owner/name --allow-other-repo]";

export function reviewLine(reviewer, sha) {
  return `Security review: no open findings (${reviewer}, ${sha})`;
}

export function parseArgs(argv) {
  const options = {
    allowOtherRepo: false,
    carryOver: false,
    dryRun: false,
    repo: DEFAULT_REPO,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (VALUE_FLAGS.has(arg)) options[VALUE_FLAGS.get(arg)] = argv[++index];
    else if (SWITCHES.has(arg)) options[SWITCHES.get(arg)] = true;
    else if (options.number === undefined && PR_NUMBER.test(arg))
      options.number = Number(arg);
    else throw new Error(`unexpected argument '${clean(arg)}'`);
  }
  if (options.number === undefined)
    throw new Error("a pull request number is needed");
  if (!REVIEWER.test(options.reviewer ?? ""))
    throw new Error(
      "--reviewer takes a role or tool name (letters, digits, '.', '_' or '-'), for example security-reviewer"
    );
  if (!FULL_SHA.test(options.reviewedHead ?? ""))
    throw new Error("--reviewed-head takes the full 40-character sha");
  if (!REPO_SLUG.test(options.repo ?? ""))
    throw new Error("--repo takes owner/name");
  if (
    options.repo.toLowerCase() !== DEFAULT_REPO.toLowerCase() &&
    !options.allowOtherRepo
  )
    throw new Error(
      `attest writes only to ${DEFAULT_REPO}; to write to ${options.repo} add --allow-other-repo`
    );
  return { ...options, reviewedHead: options.reviewedHead.toLowerCase() };
}

/**
 * The body with exactly one Security review line, the given one: the first
 * existing line is replaced, later ones are removed, and when there is none
 * the line is appended after a blank line. Line endings are kept.
 */
export function rewriteBody(body, line) {
  const text = String(body ?? "");
  const lines = text.match(LINE_WITH_ENDING) ?? [];
  const quoted = quotedLines(lines);
  const removed = [];
  const kept = [];
  let placed = false;
  for (const [index, raw] of lines.entries()) {
    if (quoted[index] || !REVIEW_LINE_START.test(raw)) {
      kept.push(raw);
    } else {
      removed.push(raw.replace(LINE_ENDING, "").trim());
      if (!placed) kept.push(line + (LINE_ENDING.exec(raw)?.[0] ?? ""));
      placed = true;
    }
  }
  if (placed) return { body: kept.join(""), removed };
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const start = text === "" || LINE_ENDING.test(text) ? text : text + eol;
  return {
    body: `${start}${start === "" ? "" : eol}${line}${eol}`,
    removed,
  };
}

function readPull(gh, number, repo) {
  const result = gh([
    "pr",
    "view",
    String(number),
    "--repo",
    repo,
    "--json",
    PULL_FIELDS,
  ]);
  if (result.status !== 0)
    throw new Error(
      `gh pr view failed: ${clean(String(result.stderr).split("\n")[0])}`
    );
  return JSON.parse(result.stdout);
}

function treeOf(gh, repo, sha) {
  const result = gh([
    "api",
    `repos/${repo}/git/commits/${sha}`,
    "--jq",
    ".tree.sha",
  ]);
  const tree = String(result.stdout ?? "").trim();
  return result.status === 0 && FULL_SHA.test(tree) ? tree.toLowerCase() : null;
}

/** Why a line for an earlier head may not move to the live head, or null. */
function carryOverProblem(options, pull, gh) {
  const earlier = reviewLineState(pull.body, options.reviewedHead);
  if (!earlier.present)
    return `the body has no valid Security review line for ${options.reviewedHead} to carry over`;
  if (earlier.reviewer !== options.reviewer)
    return `the line for ${options.reviewedHead} names reviewer '${earlier.reviewer}', not '${options.reviewer}'`;
  const reviewedTree = treeOf(gh, options.repo, options.reviewedHead);
  const liveTree = treeOf(gh, options.repo, pull.headRefOid);
  if (reviewedTree === null || liveTree === null)
    return "GitHub could not give the tree of both commits";
  return reviewedTree === liveTree
    ? null
    : `the two commits have different trees (${reviewedTree} and ${liveTree}): files changed since the review, so this head needs its own review`;
}

function refusal(options, pull, gh) {
  if (pull.state !== "OPEN") return `the PR is ${clean(pull.state)}, not open`;
  if (pull.baseRefName !== BASE)
    return `the base is '${clean(pull.baseRefName)}'; attest only writes on pull requests into ${BASE}`;
  const live = String(pull.headRefOid ?? "").toLowerCase();
  if (!FULL_SHA.test(live)) return "GitHub gave no full head sha";
  if (live === options.reviewedHead) return null;
  if (!options.carryOver)
    return "the reviewed head is not the live head; review the live head (or use --carry-over when only the commit, not the tree, changed)";
  return carryOverProblem(options, { ...pull, headRefOid: live }, gh);
}

function heads(options, pull) {
  return [
    `  reviewed head: ${options.reviewedHead}`,
    `  live head:     ${clean(pull.headRefOid)}`,
  ];
}

function change(removed, line) {
  return [...removed.map((old) => `- ${clean(old, 200)}`), `+ ${line}`];
}

const disclaimer = (options) =>
  `attest ran no review: it records what the caller stated (reviewer ${options.reviewer}, reviewed head ${options.reviewedHead}).`;

function write(options, pull, next, gh) {
  const target = [String(options.number), "--repo", options.repo];
  // Someone else may have edited the body since it was read; writing now
  // would silently undo their edit.
  const now = readPull(gh, options.number, options.repo);
  if (
    String(now.body ?? "") !== String(pull.body ?? "") ||
    String(now.headRefOid).toLowerCase() !== pull.headRefOid
  )
    return {
      exitCode: EXIT.REFUSED,
      lines: [
        "REFUSED: the PR body or head changed while attest was running; nothing was written, run it again",
        `  live head now: ${clean(now.headRefOid)}`,
      ],
    };
  const edit = gh(["pr", "edit", ...target, "--body-file", "-"], {
    input: next,
  });
  if (edit.status !== 0)
    return {
      exitCode: EXIT.UNCONFIRMED,
      lines: [`WRITE FAILED: ${clean(String(edit.stderr).split("\n")[0])}`],
    };
  const after = readPull(gh, options.number, options.repo);
  const confirmed =
    String(after.headRefOid).toLowerCase() === pull.headRefOid &&
    reviewLineState(after.body, pull.headRefOid).present;
  return confirmed
    ? { exitCode: EXIT.OK, lines: [`WROTE the line on PR #${options.number}`] }
    : {
        exitCode: EXIT.UNCONFIRMED,
        lines: [
          "NOT CONFIRMED: after the write the body has no valid line for the live head (the head moved, or the line sits inside a comment)",
          `  live head now: ${clean(after.headRefOid)}`,
        ],
      };
}

export function run(argv, { gh = defaultGh, log = console.log } = {}) {
  const options = parseArgs(argv);
  const pull = readPull(gh, options.number, options.repo);
  const problem = refusal(options, pull, gh);
  const out = [`attest PR #${options.number} (${options.repo})`];
  if (problem) {
    log([...out, `REFUSED: ${problem}`, ...heads(options, pull)].join("\n"));
    return EXIT.REFUSED;
  }
  const head = pull.headRefOid.toLowerCase();
  const line = reviewLine(options.reviewer, head);
  const { body: next, removed } = rewriteBody(pull.body, line);
  if (head !== options.reviewedHead)
    out.push(
      `Carry-over: ${options.reviewedHead} and ${head} have the identical tree.`
    );
  if (options.repo.toLowerCase() !== DEFAULT_REPO.toLowerCase())
    out.push(
      `Writing outside ${DEFAULT_REPO} because --allow-other-repo was given.`
    );
  out.push(disclaimer(options));
  if (next === String(pull.body ?? "")) {
    log([...out, `ALREADY CURRENT: ${line}`].join("\n"));
    return EXIT.OK;
  }
  out.push(...change(removed, line));
  if (options.dryRun) {
    log([...out, "DRY RUN: nothing was written"].join("\n"));
    return EXIT.OK;
  }
  const result = write(options, { ...pull, headRefOid: head }, next, gh);
  log([...out, ...result.lines].join("\n"));
  return result.exitCode;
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
    console.error(`attest: ${error instanceof Error ? error.message : error}`);
    console.error(USAGE);
    process.exitCode = EXIT.USAGE;
  }
}
