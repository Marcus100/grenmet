import assert from "node:assert/strict";
import test from "node:test";
import {
  isoWeek,
  parseArgs,
  prRecord,
  recordTokens,
  revertedPrs,
  run,
  summarise,
} from "./factory-week.mjs";
import { formatRecord } from "./run-record.mjs";

const BAD_DATE = /YYYY-MM-DD/u;
const COULD_NOT_LIST = /could not list/u;
const OWNER = "marcus100";
const HEAD = "b".repeat(40);

const record = (pr, extra = {}) => ({
  browser_check: false,
  ci_rounds: 0,
  head: HEAD,
  kind: "pr",
  pr,
  review_rounds: 0,
  wall_seconds: 60,
  ...extra,
});
const pull = (number, rec, login = "Marcus100", title = `work ${number}`) => ({
  body: "",
  comments: rec
    ? [{ author: { login }, body: formatRecord(rec) }]
    : [{ author: { login: "x" }, body: "hello" }],
  number,
  title,
});

test("parseArgs defaults to seven days ago and rejects bad dates", () => {
  const now = new Date("2026-12-06T12:00:00Z");
  assert.equal(parseArgs([], now).since, "2026-11-29");
  assert.equal(
    parseArgs(["--since", "2026-12-01", "--write"], now).write,
    true
  );
  assert.throws(() => parseArgs(["--since", "yesterday"], now), BAD_DATE);
});

test("isoWeek labels dates", () => {
  assert.equal(isoWeek(new Date("2026-12-06T00:00:00Z")), "2026-W49");
  assert.equal(isoWeek(new Date("2027-01-01T00:00:00Z")), "2026-W53");
});

test("prRecord trusts only the owner's comment about that PR", () => {
  assert.equal(prRecord(pull(1, record(1), "Marcus100"), OWNER).pr, 1);
  assert.equal(prRecord(pull(1, record(1), "intruder"), OWNER), undefined);
  assert.equal(prRecord(pull(2, record(1)), OWNER), undefined);
});

test("recordTokens sums roles and leaves unrecorded as undefined", () => {
  assert.equal(recordTokens(record(1)), undefined);
  assert.equal(
    recordTokens(
      record(1, {
        roles: [
          { model: "m", role: "a", total_tokens: 100 },
          { input_tokens: 20, model: "m", output_tokens: 5, role: "b" },
          { model: "m", role: "c" },
        ],
      })
    ),
    125
  );
});

test("revertedPrs reads revert PR titles and Revert commit subjects", () => {
  const pulls = [
    { body: "Reverts Marcus100/grenmet#10", number: 20, title: 'Revert "x"' },
    { body: "", number: 10, title: "x" },
    { body: "", number: 11, title: "y" },
  ];
  const named = revertedPrs(
    pulls,
    ['Revert "Merge pull request #11 from a/b"', 'Revert "Merge #99"'],
    new Set([10, 11])
  );
  assert.deepEqual([...named].sort(), [10, 11]);
});

test("summarise computes the rates and counts PRs without records", () => {
  const pulls = [
    pull(
      1,
      record(1, {
        browser_check: true,
        roles: [{ model: "m", role: "b", total_tokens: 1000 }],
      })
    ),
    pull(2, record(2, { ci_rounds: 2, review_rounds: 1 })),
    pull(3, undefined),
    { ...pull(4, undefined, "x", 'Revert "work 2"'), body: "Reverts #2" },
  ];
  const result = summarise(pulls, [], OWNER);
  assert.equal(result.merged, 3);
  assert.equal(result.recorded, 2);
  assert.equal(result.noRecord, 1);
  assert.equal(result.firstPass, 1);
  assert.equal(result.browserChecked, 1);
  assert.equal(result.tokenPrs, 1);
  assert.equal(result.tokensMean, 1000);
  assert.deepEqual(result.reverted, [2]);
  assert.equal(result.rounds["0"], 1);
  assert.equal(result.rounds["2"], 1);
});

test("run prints by default and writes only with --write", () => {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    return {
      status: 0,
      stderr: "",
      stdout: JSON.stringify([pull(1, record(1))]),
    };
  };
  const git = () => ({ status: 0, stdout: "" });
  const out = [];
  const now = new Date("2026-12-06T12:00:00Z");
  run(["--since", "2026-11-29"], { gh, git, now, out: (t) => out.push(t) });
  assert.ok(out[0].includes("Factory report 2026-W49"));
  assert.ok(out[0].includes("not recorded"));
  assert.equal(out.length, 1);
  assert.ok(calls[0].includes("merged:>=2026-11-29"));
});

test("run fails clearly when gh cannot list", () => {
  assert.throws(
    () =>
      run([], {
        gh: () => ({ status: 1, stderr: "", stdout: "" }),
        git: () => ({ status: 0, stdout: "" }),
        out: () => undefined,
      }),
    COULD_NOT_LIST
  );
});
