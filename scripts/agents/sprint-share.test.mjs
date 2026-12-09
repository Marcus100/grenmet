import assert from "node:assert/strict";
import test from "node:test";
import {
  shareFromGithub,
  sprintForRange,
  sprintShare,
} from "./sprint-share.mjs";

const milestones = [
  { due_on: "2026-12-06T00:00:00Z", title: "Sprint 1" },
  { due_on: "2026-12-13T00:00:00Z", title: "Sprint 2" },
];
const item = (number, title) => ({
  milestone: title ? { title } : null,
  number,
});

test("the sprint of a range is the one due inside it", () => {
  assert.equal(
    sprintForRange(milestones, "2026-11-30", "2026-12-06").title,
    "Sprint 1"
  );
  assert.equal(sprintForRange(milestones, "2027-01-01", "2027-01-07"), null);
});

test("share counts only the range's own sprint", () => {
  const r = sprintShare({
    from: "2026-11-30",
    issues: [item(1, "Sprint 1"), item(2, "Sprint 2"), item(3), item(4)],
    milestones,
    prs: [item(5, "Sprint 1"), item(6, "Sprint 1")],
    to: "2026-12-06",
  });
  assert.deepEqual(r.issues, { inSprint: 1, share: 25, total: 4 });
  assert.deepEqual(r.prs, { inSprint: 2, share: 100, total: 2 });
  assert.equal(r.sprint, "Sprint 1");
});

test("an empty range has no share", () => {
  const r = sprintShare({
    from: "2026-11-30",
    issues: [],
    milestones,
    prs: [],
    to: "2026-12-06",
  });
  assert.equal(r.issues.share, null);
});

test("shareFromGithub queries closed issues and merged PRs across two pages", () => {
  const queries = [];
  const gh = (args) => {
    const joined = args.join(" ");
    assert.ok(joined.includes("--slurp"));
    if (joined.includes("/milestones")) return JSON.stringify([milestones]);
    queries.push(joined);
    return joined.includes("is:pr")
      ? JSON.stringify([{ items: [item(7, "Sprint 1")] }])
      : JSON.stringify([
          { items: [item(1, "Sprint 1")] },
          { items: [item(2)] },
        ]);
  };
  const r = shareFromGithub({ from: "2026-11-30", gh, to: "2026-12-06" });
  assert.equal(r.issues.total, 2);
  assert.equal(r.issues.share, 50);
  assert.equal(r.prs.share, 100);
  assert.ok(
    queries[0].includes("is:issue+is:closed+closed:2026-11-30..2026-12-06")
  );
  assert.ok(queries[1].includes("is:pr+is:merged+merged:"));
});

test("bad dates are refused", () => {
  assert.throws(() => shareFromGithub({ from: "x", gh: () => "", to: "y" }));
});
