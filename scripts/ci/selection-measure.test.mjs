import assert from "node:assert/strict";
import test from "node:test";

import {
  headRuns,
  measurePullRequest,
  skippedGroups,
  summarize,
} from "./selection-measure.mjs";

const runs = [
  { name: "API Tests (shard 1/3)", minutes: 10 },
  { name: "TypeScript Tests", minutes: 6 },
  { name: "Browser journeys", minutes: 8 },
  { name: "Analyze (python)", minutes: 4 },
  { name: "Biome Check", minutes: 1 },
];
const pr = (number, paths, labels = []) => ({
  number,
  files: paths.map((path) => ({ path })),
  labels: labels.map((name) => ({ name })),
});

test("a web-only change skips the API suite and CodeQL Python", () => {
  const row = measurePullRequest(pr(1, ["apps/web/gms/src/page.tsx"]), runs);
  assert.equal(row.jobs, 2);
  assert.equal(row.minutes, 14);
  assert.equal(row.totalJobs, 5);
});

test("a change that selects everything saves nothing", () => {
  const row = measurePullRequest(pr(2, [".github/workflows/ci-api.yml"]), runs);
  assert.deepEqual([row.jobs, row.minutes], [0, 0]);
});

test("the ci:full label saves nothing", () => {
  const row = measurePullRequest(
    pr(3, ["apps/web/gms/src/page.tsx"], ["ci:full"]),
    runs
  );
  assert.equal(row.jobs, 0);
});

test("a docs-only change skips every selectable check", () => {
  const row = measurePullRequest(pr(4, ["docs/agents/workflow.md"]), runs);
  assert.equal(row.jobs, 4);
  assert.equal(row.minutes, 28);
  assert.ok(skippedGroups({ api: false, storage: true, webtests: true, journeys: true, apiContract: true, codeql: ["python", "javascript-typescript"] }).includes("api"));
});

test("summarize totals the rows", () => {
  const rows = [
    measurePullRequest(pr(1, ["apps/web/gms/src/page.tsx"]), runs),
    measurePullRequest(pr(2, [".github/x.yml"]), runs),
  ];
  assert.deepEqual(summarize(rows), {
    pullRequests: 2,
    withSkips: 1,
    jobsSkipped: 2,
    jobsTotal: 10,
    minutesSaved: 14,
  });
});

test("headRuns turns timestamps into minutes", () => {
  const gh = () => "Job\t2026-12-01T10:00:00Z\t2026-12-01T10:05:30Z\n";
  assert.deepEqual(headRuns("sha", "o/r", gh), [{ name: "Job", minutes: 5.5 }]);
});
