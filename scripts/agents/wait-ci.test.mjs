import assert from "node:assert/strict";
import test from "node:test";
import { parseArgs, readChecks, run } from "./wait-ci.mjs";

const done = (name, conclusion) => ({ __typename: "CheckRun", conclusion, name, status: "COMPLETED" });
const busy = (name) => ({ __typename: "CheckRun", name, status: "IN_PROGRESS" });

function harness(sequence) {
  let call = 0;
  let clock = 0;
  const lines = [];
  const gh = () => {
    const rollup = sequence[Math.min(call++, sequence.length - 1)];
    return { status: 0, stdout: JSON.stringify({ statusCheckRollup: rollup }) };
  };
  return { lines, opts: { gh, now: () => clock, out: (l) => lines.push(l), wait: (ms) => { clock += ms; } }, calls: () => call };
}

test("parseArgs tells PR numbers from shas", () => {
  assert.equal(parseArgs(["123"]).kind, "pr");
  assert.equal(parseArgs(["a1b2c3d4e5"]).kind, "sha");
  assert.ok(parseArgs([]).error);
  assert.ok(parseArgs(["1", "--minutes", "0"]).error);
});

test("polls until pending ends, then reports failures", () => {
  const h = harness([[busy("a")], [busy("a")], [done("a", "FAILURE"), done("b", "SUCCESS")]]);
  assert.equal(run(["5"], h.opts), 1);
  assert.equal(h.calls(), 3);
  assert.deepEqual(h.lines, ["FAIL a", "wait-ci: 1 ok, 1 failed"]);
});

test("all green exits 0", () => {
  const h = harness([[done("a", "SUCCESS")]]);
  assert.equal(run(["5"], h.opts), 0);
});

test("no checks yet counts as pending and times out", () => {
  const h = harness([[]]);
  assert.equal(run(["5", "--minutes", "1", "--poll-seconds", "30"], h.opts), 4);
  assert.match(h.lines[0], /timed out/u);
});

test("unreadable gh exits 3", () => {
  assert.equal(run(["5"], { gh: () => ({ status: 1, stdout: "" }), out() {}, now: () => 0, wait() {} }), 3);
});

test("a commit sha reads check runs and statuses", () => {
  const seen = [];
  const gh = (args) => {
    seen.push(args[1]);
    return args[1].endsWith("/status")
      ? { status: 0, stdout: "ctx\tfailure\n" }
      : { status: 0, stdout: "build\tcompleted\tsuccess\nlint\tin_progress\t\n" };
  };
  const checks = readChecks(gh, parseArgs(["a1b2c3d4e5"]));
  assert.equal(checks.length, 3);
  assert.equal(checks[0].conclusion, "SUCCESS");
  assert.equal(checks[2].state, "FAILURE");
  assert.equal(seen.length, 2);
});

test("--minutes is capped and must be finite", () => {
  assert.ok(parseArgs(["5", "--minutes", "121"]).error);
  assert.ok(parseArgs(["5", "--minutes", "Infinity"]).error);
  assert.ok(parseArgs(["5", "--minutes", "NaN"]).error);
  assert.ok(parseArgs(["5", "--poll-seconds", "Infinity"]).error);
  assert.equal(parseArgs(["5", "--minutes", "120"]).minutes, 120);
});

test("every gh call has a 60 second timeout", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./wait-ci.mjs", import.meta.url), "utf8");
  assert.match(source, /timeout: GH_TIMEOUT_MS/u);
  const { GH_TIMEOUT_MS } = await import("./wait-ci.mjs");
  assert.equal(GH_TIMEOUT_MS, 60_000);
});
