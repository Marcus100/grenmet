#!/usr/bin/env node
// Owner rule: commits carry no co-author trailer. Agent tools add one by
// default, and 69 commits on dev had one in the ten days to 1 Dec 2026, so CI
// checks every commit a pull request into dev adds.
// Usage: node scripts/guardrails/check-commit-trailers.mjs --base <sha> --head <sha>
//        node scripts/guardrails/check-commit-trailers.mjs --message-file <path>
// Exit codes: 0 clean, 1 a commit has the trailer, 2 the check could not run.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE =
  "Usage: check-commit-trailers.mjs --base <sha> --head <sha> | --message-file <path>";
// A trailer line, any case and spacing: "Co-Authored-By: Name <mail>".
const CO_AUTHOR = /^[ \t]*co-authored-by[ \t]*:/imu;
// `git log -z` ends each commit with NUL, which git commit cannot put in a
// message. A separator a message can contain would let a trailer placed after
// it parse as a commit of its own and pass.
const RECORD = "\u0000";

/** Commits ({ sha, message }) whose message has a co-author trailer line. */
export function commitsWithCoAuthor(commits) {
  return commits.filter(({ message }) => CO_AUTHOR.test(String(message ?? "")));
}

/** Parses `git log -z --format=%H%n%B` output: "<sha>\n<message>" records. */
export function parseLog(output) {
  return output
    .split(RECORD)
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const newline = record.indexOf("\n");
      return newline === -1
        ? { message: "", sha: record.trim() }
        : { message: record.slice(newline + 1), sha: record.slice(0, newline) };
    });
}

/**
 * Commits in `git log -z --format=%H%n%B` output that carry the trailer.
 * Belt and braces: a trailer line in the raw output that no parsed commit
 * carries still fails, reported for the range as a whole.
 */
export function findCoAuthored(output) {
  const bad = commitsWithCoAuthor(parseLog(output));
  if (bad.length === 0 && CO_AUTHOR.test(output))
    return [{ message: "(a commit in the range)", sha: "unparsed" }];
  return bad;
}

function rangeResult(base, head) {
  const result = spawnSync(
    "git",
    ["log", "-z", "--format=%H%n%B", `${base}..${head}`],
    { encoding: "utf8", maxBuffer: 1e8 }
  );
  if (result.status !== 0) throw new Error(result.stderr.trim());
  return {
    bad: findCoAuthored(result.stdout),
    total: parseLog(result.stdout).length,
  };
}

function check(args) {
  if (args.length === 2 && args[0] === "--message-file" && args[1]) {
    const message = readFileSync(args[1], "utf8");
    return { bad: commitsWithCoAuthor([{ message, sha: args[1] }]), total: 1 };
  }
  if (args.length === 4 && args[0] === "--base" && args[2] === "--head")
    return rangeResult(args[1], args[3]);
  throw new Error(USAGE);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { bad, total } = check(process.argv.slice(2));
    if (bad.length === 0) {
      console.log(
        `commit trailers: ${total} commit(s), none has a co-author trailer`
      );
    } else {
      console.error(
        "Commits must not carry a co-author trailer (owner rule). Remove the line from:"
      );
      for (const { sha, message } of bad)
        console.error(`  ${sha.slice(0, 12)} ${message.split("\n")[0]}`);
      console.error(
        "Agents never force-push: commit the same change again without the line on a new branch from dev and open a new PR."
      );
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  }
}
