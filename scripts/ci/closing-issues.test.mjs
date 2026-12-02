import assert from "node:assert/strict";
import test from "node:test";
import { closingIssues, issuesForEvent } from "./closing-issues.mjs";

test("finds GitHub closing keywords in commit messages", () => {
  const commits = [
    { id: "a1", message: "fix(api): thing\n\nFixes #12, resolves #13" },
    { id: "b2", message: "ci: shard (Closes #12)" },
    { id: "c3", message: "refactor: tidy\n\nRefs #14" },
    { id: "d4", message: "chore: fixed: #15 and closed #16" },
  ];
  assert.deepEqual(closingIssues(commits), [
    { issue: 12, sha: "a1" },
    { issue: 13, sha: "a1" },
    { issue: 15, sha: "d4" },
    { issue: 16, sha: "d4" },
  ]);
});

test("ignores other repositories, plain references and missing input", () => {
  assert.deepEqual(
    closingIssues([
      { id: "x", message: "Fixes other/repo#3, see #4, prefix#5" },
    ]),
    []
  );
  assert.deepEqual(closingIssues(undefined), []);
});

const MERGE = "m".repeat(40);
// A pull_request "closed" event payload; body is the body at merge time.
const closedPr = (overrides = {}) => ({
  action: "closed",
  pull_request: {
    base: { ref: "dev" },
    body: "",
    merge_commit_sha: MERGE,
    merged: true,
    number: 7,
    ...overrides,
  },
});
const pushOf = (commits) => ({ commits, head_commit: commits.at(-1) ?? null });

test("a Fixes line only in the merged PR body closes the issue (#2163)", () => {
  assert.deepEqual(issuesForEvent(closedPr({ body: "Summary\n\nFixes #21" })), [
    { issue: 21, pr: 7, sha: MERGE },
  ]);
  // The push of the same merge carries no keyword, so it closes nothing.
  assert.deepEqual(
    issuesForEvent(
      pushOf([{ id: MERGE, message: "Merge pull request #7 from x/y" }])
    ),
    []
  );
});

test("a Fixes line only in a commit message closes the issue on push", () => {
  const push = pushOf([
    { id: "a1", message: "fix: thing\n\nFixes #22" },
    { id: MERGE, message: "Merge pull request #7 from x/y" },
  ]);
  assert.deepEqual(issuesForEvent(push), [{ issue: 22, sha: "a1" }]);
  assert.deepEqual(issuesForEvent(closedPr({ body: "Refs #23" })), []);
});

test("an issue named in both is found by each event; the second close is a no-op", () => {
  const push = pushOf([{ id: "a1", message: "fix: thing\n\nFixes #24" }]);
  assert.deepEqual(issuesForEvent(push), [{ issue: 24, sha: "a1" }]);
  // The workflow skips an issue that is no longer open.
  assert.deepEqual(
    issuesForEvent(closedPr({ body: "Fixes #24\nCloses #25" })),
    [
      { issue: 24, pr: 7, sha: MERGE },
      { issue: 25, pr: 7, sha: MERGE },
    ]
  );
});

test("PR bodies use the same keyword rules as commit messages", () => {
  assert.deepEqual(
    issuesForEvent(
      closedPr({ body: "Fixes other/repo#3, see #4, prefix#5, Refs #6" })
    ),
    []
  );
});

test("only a PR merged into dev counts, and only its body at merge", () => {
  assert.deepEqual(
    issuesForEvent(closedPr({ body: "Fixes #31", merged: false })),
    []
  );
  assert.deepEqual(
    issuesForEvent(closedPr({ base: { ref: "staging" }, body: "Fixes #32" })),
    []
  );
  assert.deepEqual(issuesForEvent({}), []);
  assert.deepEqual(issuesForEvent(null), []);
});
