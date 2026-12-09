import assert from "node:assert/strict";
import test from "node:test";
import { hasEvidence, sweep } from "./close-evidence.mjs";

const NOW = Date.parse("2026-12-06T12:00:00Z");
const CLOSED = "2026-12-05T10:00:00Z";

const issue = (number, extra = {}) => ({
  closedAt: CLOSED,
  closedByPullRequestsReferences: [],
  comments: [],
  number,
  title: `t${number}`,
  url: `u${number}`,
  ...extra,
});
const comment = (body) => ({ body, createdAt: CLOSED });

function fakeGh(issues, closers, calls = []) {
  return (args) => {
    calls.push(args);
    if (args[0] === "issue" && args[1] === "list") return JSON.stringify(issues);
    if (args[0] === "api") {
      const n = Number(args[1].split("/")[4]);
      return JSON.stringify([{ actor: { login: closers[n] }, event: "closed", commit_id: null }]);
    }
    return "";
  };
}

test("evidence detection", () => {
  assert.ok(hasEvidence("Done.\nEvidence: https://x/runs/1"));
  assert.ok(hasEvidence("see https://github.com/Marcus100/grenmet/pull/12"));
  assert.ok(!hasEvidence("fixed, trust me"));
});

test("flags a manual close without evidence, passes the rest", () => {
  const issues = [
    issue(1, { comments: [comment("fixed")] }),
    issue(2, { comments: [comment("Evidence: abc1234")] }),
    issue(3),
    issue(4, { closedByPullRequestsReferences: [{ number: 9 }] }),
  ];
  const closers = { 1: "Marcus100", 2: "Marcus100", 3: "github-actions[bot]", 4: "Marcus100" };
  const out = sweep({ days: 7, gh: fakeGh(issues, closers), now: NOW, repo: "o/r" });
  assert.deepEqual(out.map((o) => o.number), [1]);
});

test("--reopen reopens offenders only when asked", () => {
  const calls = [];
  const gh = fakeGh([issue(1)], { 1: "Marcus100" }, calls);
  sweep({ days: 7, gh, now: NOW, repo: "o/r" });
  assert.ok(!calls.some((c) => c[1] === "reopen"));
  sweep({ days: 7, gh, now: NOW, repo: "o/r", reopen: true });
  assert.ok(calls.some((c) => c[1] === "reopen" && c[2] === "1"));
});
