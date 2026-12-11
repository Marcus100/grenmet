import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { requiredChecks } from "./promotion-checks.mjs";
import { MERGE_GROUP_WORKFLOWS, queueVerified } from "./queue-verified.mjs";

const SHA = "d".repeat(40);
const RULESETS_TEXT = readFileSync(
  new URL("../../infra/github/rulesets.json", import.meta.url),
  "utf8"
);
const CHECKS = requiredChecks(JSON.parse(RULESETS_TEXT));
const NO_RUN = /no successful merge-queue run/u;

const git = (args) => {
  if (args[0] === "show" && args[1] === `${SHA}:infra/github/rulesets.json`)
    return RULESETS_TEXT;
  throw new Error(`unexpected git ${args.join(" ")}`);
};

/** The two GitHub lookups: workflow runs of the merge_group event, then check-runs. */
function gh({
  runs = MERGE_GROUP_WORKFLOWS.map((name) => [name, "success"]),
  checks = CHECKS.map(({ name, appId }) => [name, "success", appId]),
} = {}) {
  return (args) => {
    const path = args.at(2);
    if (path.includes("/actions/runs?")) {
      assert.ok(
        path.includes(`head_sha=${SHA}`) && path.includes("event=merge_group")
      );
      return runs.map((row) => row.join("\t")).join("\n");
    }
    assert.ok(path.includes(`/commits/${SHA}/check-runs`));
    return checks.map((row) => row.join("\t")).join("\n");
  };
}

const ask = (overrides) =>
  queueVerified({
    git,
    gh: gh(),
    repository: "Marcus100/grenmet",
    sha: SHA,
    ...overrides,
  });

test("a commit the merge queue tested, with every required check green, is verified", () => {
  assert.equal(ask().verified, true);
});

test("a commit with no merge-queue run (the queue is off) runs every check", () => {
  const result = ask({ gh: gh({ runs: [] }) });
  assert.equal(result.verified, false);
  assert.match(result.reason, NO_RUN);
});

test("a failed, cancelled or missing queue workflow runs every check", () => {
  for (const state of ["failure", "cancelled", "in_progress"]) {
    const runs = MERGE_GROUP_WORKFLOWS.map((name, index) => [
      name,
      index === 0 ? state : "success",
    ]);
    const result = ask({ gh: gh({ runs }) });
    assert.equal(result.verified, false, state);
    assert.match(result.reason, NO_RUN);
  }
  const missing = MERGE_GROUP_WORKFLOWS.slice(1).map((name) => [
    name,
    "success",
  ]);
  assert.equal(ask({ gh: gh({ runs: missing }) }).verified, false);
});

test("a queue run is not enough when a required check did not pass", () => {
  const [first, ...rest] = CHECKS;
  const passing = rest.map(({ name, appId }) => [name, "success", appId]);
  for (const checks of [
    [[first.name, "failure", first.appId], ...passing],
    passing,
  ]) {
    const result = ask({ gh: gh({ checks }) });
    assert.equal(result.verified, false);
    assert.match(result.reason, new RegExp(first.name, "u"));
  }
});

test("a lookup error runs every check", () => {
  const result = ask({
    gh: () => {
      throw new Error("API unavailable");
    },
  });
  assert.equal(result.verified, false);
});

test("the workflow names match the workflows that run on merge_group", () => {
  for (const [file, name] of [
    ["ci-api.yml", "CI"],
    ["ci-web.yml", "CI — Web Apps"],
    ["ci-api-client.yml", "API Client Generation"],
  ]) {
    const source = readFileSync(`.github/workflows/${file}`, "utf8");
    assert.ok(
      source.startsWith(`name: ${name}\n`) ||
        source.includes(`\nname: ${name}\n`),
      file
    );
    assert.ok(MERGE_GROUP_WORKFLOWS.includes(name), name);
  }
});
