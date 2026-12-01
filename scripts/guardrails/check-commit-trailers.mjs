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
const FIELD = "\u001f";
const RECORD = "\u001e";
const LEADING_SPACE = /^\s+/u;

/** Commits ({ sha, message }) whose message has a co-author trailer line. */
export function commitsWithCoAuthor(commits) {
  return commits.filter(({ message }) => CO_AUTHOR.test(String(message ?? "")));
}

/** Parses `git log --format=%H%x1f%B%x1e` output. */
export function parseLog(output) {
  return output
    .split(RECORD)
    .map((record) => record.replace(LEADING_SPACE, ""))
    .filter(Boolean)
    .map((record) => {
      const [sha, ...rest] = record.split(FIELD);
      return { message: rest.join(FIELD), sha: sha.trim() };
    });
}

function rangeCommits(base, head) {
  const result = spawnSync(
    "git",
    ["log", "--format=%H%x1f%B%x1e", `${base}..${head}`],
    { encoding: "utf8", maxBuffer: 1e8 }
  );
  if (result.status !== 0) throw new Error(result.stderr.trim());
  return parseLog(result.stdout);
}

function commitsFor(args) {
  if (args.length === 2 && args[0] === "--message-file" && args[1])
    return [{ message: readFileSync(args[1], "utf8"), sha: args[1] }];
  if (args.length === 4 && args[0] === "--base" && args[2] === "--head")
    return rangeCommits(args[1], args[3]);
  throw new Error(USAGE);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const commits = commitsFor(process.argv.slice(2));
    const bad = commitsWithCoAuthor(commits);
    if (bad.length === 0) {
      console.log(
        `commit trailers: ${commits.length} commit(s), none has a co-author trailer`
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
