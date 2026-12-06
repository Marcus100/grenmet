import assert from "node:assert/strict";
import test from "node:test";
import {
  currentSprint,
  EMERGENCY_LABELS,
  FAILURE_LABELS,
  pickFromGithub,
  pickIssues,
} from "./pick-issue.mjs";

const milestones = [
  { due_on: "2026-12-20T00:00:00Z", state: "open", title: "Sprint 3" },
  { due_on: "2026-12-13T00:00:00Z", state: "open", title: "Sprint 2" },
  { due_on: "2026-12-06T00:00:00Z", state: "closed", title: "Sprint 1" },
  { due_on: "2026-12-01T00:00:00Z", state: "open", title: "Backlog" },
];
const issue = (number, ms, ...labels) => ({
  labels: labels.map((name) => ({ name })),
  milestone: ms ? { title: ms } : null,
  number,
  title: `issue ${number}`,
});

test("current sprint is the open Sprint N with the nearest due date", () => {
  assert.equal(currentSprint(milestones).title, "Sprint 2");
  assert.equal(currentSprint([]), null);
});

test("sprint issues come before bugs outside the sprint", () => {
  const { picks, sprint } = pickIssues(
    [issue(1, null, "bug"), issue(2, "Sprint 2"), issue(3, "Sprint 3")],
    milestones
  );
  assert.equal(sprint, "Sprint 2");
  assert.deepEqual(
    picks.map((p) => p.number),
    [2, 1]
  );
  assert.ok(picks[0].reason.includes("in Sprint 2"));
  assert.ok(picks[1].reason.includes("outside the sprint"));
});

test("within the sprint failures go first, then the rest", () => {
  const { picks } = pickIssues(
    [issue(5, "Sprint 2"), issue(9, "Sprint 2", "bug"), issue(1, null, "bug")],
    milestones,
    { limit: 3 }
  );
  assert.deepEqual(
    picks.map((p) => p.number),
    [9, 5, 1]
  );
});

test("outside the sprint: bugs before other work, with the reason", () => {
  const { picks } = pickIssues(
    [issue(1, null), issue(2, null, "bug")],
    milestones
  );
  assert.deepEqual(
    picks.map((p) => p.number),
    [2, 1]
  );
  assert.ok(picks[0].reason.includes("no sprint issue is ready"));
});

test("an emergency label beats the sprint and says so", () => {
  const { picks } = pickIssues(
    [issue(2, "Sprint 2"), issue(8, null, "incident")],
    milestones,
    { limit: 1 }
  );
  assert.equal(picks[0].number, 8);
  assert.equal(picks[0].group, "emergency");
  assert.ok(picks[0].reason.includes("incident"));
});

test("pickFromGithub reads through a fake gh and skips pull requests", () => {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(" "));
    return args.join(" ").includes("/milestones")
      ? JSON.stringify(milestones)
      : JSON.stringify([
          issue(4, "Sprint 2"),
          { ...issue(6, "Sprint 2"), pull_request: {} },
        ]);
  };
  const { picks } = pickFromGithub({ gh });
  assert.deepEqual(
    picks.map((p) => p.number),
    [4]
  );
  assert.equal(calls.length, 2);
});

test("every label the picker reads exists in the repository", () => {
  const repoLabels = new Set([
    "area:security",
    "bug",
    "incident",
    "ready-for-agent",
    "security",
    "staging-smoke",
  ]);
  for (const label of [...FAILURE_LABELS, ...EMERGENCY_LABELS])
    assert.ok(repoLabels.has(label), `unknown label ${label}`);
});
