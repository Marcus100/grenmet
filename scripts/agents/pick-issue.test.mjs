import assert from "node:assert/strict";
import test from "node:test";
import {
  currentSprint,
  EMERGENCY_LABELS,
  FAILURE_LABELS,
  parseCandidates,
  parseQueue,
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

const fakeGh =
  (byNumber, calls = []) =>
  (args) => {
    const joined = args.join(" ");
    calls.push(joined);
    if (joined.includes("/milestones")) {
      assert.ok(joined.includes("--slurp"));
      return JSON.stringify([[milestones[0]], [milestones[1]]]);
    }
    const n = Number(joined.split("/issues/")[1]);
    return JSON.stringify(byNumber[n]);
  };

test("an issue outside the candidate list is never picked, even with incident", () => {
  const byNumber = {
    4: issue(4, "Sprint 2"),
    99: issue(99, null, "incident"),
  };
  const calls = [];
  const { picks } = pickFromGithub({
    candidates: [4],
    gh: fakeGh(byNumber, calls),
  });
  assert.deepEqual(
    picks.map((p) => p.number),
    [4]
  );
  assert.ok(calls.every((c) => !c.includes("/issues/99")));
  assert.ok(calls.every((c) => !c.includes("ready-for-agent")));
});

test("an empty candidate list picks nothing and fetches nothing", () => {
  const calls = [];
  const r = pickFromGithub({ candidates: [], gh: fakeGh({}, calls) });
  assert.deepEqual(r.picks, []);
  assert.equal(calls.length, 0);
});

test("missing candidates are refused", () => {
  assert.throws(() => pickFromGithub({ gh: fakeGh({}) }));
});

test("milestones from two pages are flattened and pull requests skipped", () => {
  const { picks, sprint } = pickFromGithub({
    candidates: [4, 6],
    gh: fakeGh({
      4: issue(4, "Sprint 3"),
      6: { ...issue(6, "Sprint 2"), pull_request: {} },
    }),
  });
  assert.equal(sprint, "Sprint 2");
  assert.deepEqual(
    picks.map((p) => p.number),
    [4]
  );
});

test("friction comes after failures and before the rest; rest follows the queue", () => {
  const issues = [
    issue(1, "Sprint 2"),
    issue(2, "Sprint 2"),
    issue(3, "Sprint 2", "friction"),
    issue(4, "Sprint 2", "staging-smoke"),
  ];
  const { picks } = pickIssues(issues, milestones, {
    limit: 4,
    queue: [2, 1],
  });
  assert.deepEqual(
    picks.map((p) => p.number),
    [4, 3, 2, 1]
  );
});

test("parseQueue reads unticked items in order and parseCandidates validates", () => {
  assert.deepEqual(
    parseQueue("- [x] #5 done\n- [ ] #9 a\n- [ ] #7 b\n"),
    [9, 7]
  );
  assert.deepEqual(
    parseCandidates("12,34", () => ""),
    [12, 34]
  );
  assert.deepEqual(
    parseCandidates("-", () => "[5, 6]"),
    [5, 6]
  );
  assert.throws(() => parseCandidates("x", () => ""));
});

test("every label the picker reads exists in the repository", () => {
  const repoLabels = new Set([
    "area:security",
    "bug",
    "ci-health",
    "friction",
    "incident",
    "ready-for-agent",
    "security",
    "staging-smoke",
  ]);
  for (const label of [...FAILURE_LABELS, ...EMERGENCY_LABELS])
    assert.ok(repoLabels.has(label), `unknown label ${label}`);
});
