import assert from "node:assert/strict";
import test from "node:test";
import {
  closingIssues,
  mergeCandidates,
  mergedPulls,
} from "./closing-issues.mjs";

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
const merged = (overrides = {}) => ({
  base: { ref: "dev" },
  body: "",
  merge_commit_sha: MERGE,
  merged_at: "2026-12-01T00:00:00Z",
  number: 7,
  ...overrides,
});
const pushOf = (commits) => ({
  commits,
  head_commit: commits.at(-1) ?? null,
});
const fakeApi = (byPath) => {
  const calls = [];
  const api = (path) => {
    calls.push(path);
    return Promise.resolve(byPath[path] ?? []);
  };
  return { api, calls };
};

test("a Fixes line only in the merged PR body closes the issue (#2163)", async () => {
  const event = pushOf([
    { id: "a1", message: "feat: work" },
    { id: MERGE, message: "Merge pull request #7 from x/y\n\nfeat: work" },
  ]);
  const { api, calls } = fakeApi({
    [`commits/${MERGE}/pulls?per_page=100`]: [
      merged({ body: "Summary\n\nFixes #21" }),
    ],
  });
  const pulls = await mergedPulls(event, api);
  assert.deepEqual(calls, [`commits/${MERGE}/pulls?per_page=100`]);
  assert.deepEqual(closingIssues(event.commits, pulls), [
    { issue: 21, pr: 7, sha: MERGE },
  ]);
});

test("a Fixes line only in a commit message still closes the issue", async () => {
  const event = pushOf([
    { id: "a1", message: "fix: thing\n\nFixes #22" },
    { id: MERGE, message: "Merge pull request #7 from x/y" },
  ]);
  const { api } = fakeApi({
    [`commits/${MERGE}/pulls?per_page=100`]: [
      merged({ body: "No keywords, Refs #23" }),
    ],
  });
  assert.deepEqual(
    closingIssues(event.commits, await mergedPulls(event, api)),
    [{ issue: 22, sha: "a1" }]
  );
});

test("an issue named in both keeps the commit; the body adds the rest", async () => {
  const event = pushOf([
    { id: "a1", message: "fix: thing\n\nFixes #24" },
    { id: MERGE, message: "Merge pull request #7 from x/y" },
  ]);
  const { api } = fakeApi({
    [`commits/${MERGE}/pulls?per_page=100`]: [
      merged({ body: "Fixes #24\nCloses #25\nresolves: #24" }),
    ],
  });
  assert.deepEqual(
    closingIssues(event.commits, await mergedPulls(event, api)),
    [
      { issue: 24, sha: "a1" },
      { issue: 25, pr: 7, sha: MERGE },
    ]
  );
});

test("PR bodies use the same keyword rules as commit messages", () => {
  const pulls = [
    {
      body: "Fixes other/repo#3, see #4, prefix#5, Refs #6",
      number: 1,
      sha: "s",
    },
  ];
  assert.deepEqual(closingIssues([], pulls), []);
});

test("only a PR merged into dev by the pushed commit counts", async () => {
  const event = pushOf([
    { id: MERGE, message: "Merge pull request #7 from x/y" },
  ]);
  const { api } = fakeApi({
    [`commits/${MERGE}/pulls?per_page=100`]: [
      merged({ body: "Fixes #30", merge_commit_sha: "other", number: 8 }),
      merged({ body: "Fixes #31", merged_at: null, number: 9 }),
      merged({ base: { ref: "staging" }, body: "Fixes #32", number: 10 }),
      merged({ body: "Fixes #33", number: 11 }),
    ],
  });
  assert.deepEqual(await mergedPulls(event, api), [
    { body: "Fixes #33", number: 11, sha: MERGE },
  ]);
});

test("merge commits and the head commit are the only API lookups", () => {
  const event = pushOf([
    { id: "a1", message: "feat: a" },
    { id: "m1", message: "Merge pull request #1 from x/a" },
    { id: "b2", message: "Merge branch 'dev' into x" },
    { id: "s3", message: "feat: squashed (#2)" },
  ]);
  assert.deepEqual(mergeCandidates(event), ["m1", "s3"]);
  assert.deepEqual(mergeCandidates({}), []);
});

test("one failed PR lookup keeps the others and is reported", async () => {
  const other = "o".repeat(40);
  const event = pushOf([
    { id: other, message: "Merge pull request #6 from x/z" },
    { id: MERGE, message: "Merge pull request #7 from x/y" },
  ]);
  const warned = [];
  const api = (path) =>
    path.startsWith(`commits/${other}/`)
      ? Promise.reject(new Error("HTTP 502"))
      : Promise.resolve([merged({ body: "Fixes #40" })]);
  const pulls = await mergedPulls(event, api, (sha, error) =>
    warned.push([sha, error.message])
  );
  assert.deepEqual(pulls, [{ body: "Fixes #40", number: 7, sha: MERGE }]);
  assert.deepEqual(warned, [[other, "HTTP 502"]]);
  // The default warn is silent, never a throw.
  assert.deepEqual(await mergedPulls(event, api), pulls);
});
