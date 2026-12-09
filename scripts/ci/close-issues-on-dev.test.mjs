import assert from "node:assert/strict";
import test from "node:test";
import { closeAll } from "./close-issues-on-dev.mjs";

const quiet = { log: { log: () => undefined } };

/** Fake gh: issues maps number -> { state, pull } or an error string. */
function fakeGh(issues, closeResults = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    if (args[0] === "api") {
      const n = args[1].split("/").pop();
      const issue = issues[n];
      if (issue === undefined) {
        return { status: 1, stderr: "gh: Not Found (HTTP 404)", stdout: "" };
      }
      if (typeof issue === "string") {
        return { status: 1, stderr: issue, stdout: "" };
      }
      return {
        status: 0,
        stderr: "",
        stdout: JSON.stringify({
          state: issue.state,
          ...(issue.pull ? { pull_request: {} } : {}),
        }),
      };
    }
    const n = args[2];
    const result = closeResults[n] ?? { status: 0, stderr: "" };
    if (result.status === 0 && issues[n]) issues[n].state = "closed";
    return { stdout: "", ...result };
  };
  return { calls, gh };
}

const run = (entries, fake) =>
  closeAll(entries, {
    gh: fake.gh,
    repo: "o/r",
    server: "https://github.com",
    ...quiet,
  });
const closes = (fake) => fake.calls.filter((c) => c[0] === "issue");

test("closes an open issue with a link to the commit", () => {
  const fake = fakeGh({ 1: { state: "open" } });
  assert.equal(run([{ issue: 1, sha: "abc" }], fake), 0);
  assert.equal(closes(fake).length, 1);
  assert.match(closes(fake)[0].at(-1), /commit\/abc/u);
});

test("skips closed, missing and pull request numbers and carries on", () => {
  const fake = fakeGh({
    1: { state: "closed" },
    3: { state: "open", pull: true },
    4: { state: "open" },
  });
  const entries = [1, 2, 3, 4].map((issue) => ({ issue, sha: "s" }));
  assert.equal(run(entries, fake), 0);
  assert.deepEqual(
    closes(fake).map((c) => c[2]),
    ["4"]
  );
});

test("an issue closed by another run during the close is skipped", () => {
  const issues = { 1: { state: "open" } };
  const fake = fakeGh(issues, {
    1: { status: 1, stderr: "already closed" },
  });
  const gh = (args) => {
    const res = fake.gh(args);
    if (args[0] === "issue") issues[1].state = "closed";
    return res;
  };
  assert.equal(
    closeAll([{ issue: 1, sha: "s" }], { gh, repo: "o/r", server: "x", ...quiet }),
    0
  );
});

test("a real API failure fails the run after the other issues are tried", () => {
  const fake = fakeGh(
    { 1: "HTTP 500: server error", 2: { state: "open" }, 3: { state: "open" } },
    { 3: { status: 1, stderr: "HTTP 502" } }
  );
  const entries = [1, 2, 3].map((issue) => ({ issue, sha: "s" }));
  assert.equal(run(entries, fake), 2);
  assert.equal(closes(fake).length, 2);
});
