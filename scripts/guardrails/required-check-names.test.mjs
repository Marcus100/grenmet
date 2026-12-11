// Every check that infra/github/rulesets.json requires (dev, staging, main) must
// come from exactly one job per trigger family across .github/workflows: one in
// the workflows that run for pull requests and pushes, and, where a merge queue
// needs the name too, one in a workflow that runs on merge_group only (#3268).
// A second job in the same family with the same name could report green under a
// required name and shadow the real one (#3537).
// Part of #3522. No YAML library at the repo root, so jobs are read by indent:
// a job is a two-space key under `jobs:`; its check name is its four-space
// `name:` or, without one, the key.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const ROOT = new URL("../../", import.meta.url);
const JOBS_LINE = /^jobs:\s*$/mu;
const TOP_LEVEL_KEY = /^\S/u;
const JOB_KEY = /^ {2}([A-Za-z0-9_-]+):\s*(?:#.*)?$/u;
const JOB_NAME = /^ {4}name:\s*(.+?)\s*$/u;
const TRAILING_COMMENT = /\s+#.*$/u;
const QUOTED = /^(["'])(.*)\1$/u;
const ON_BLOCK = /^(?:"on"|on):\s*(.*)$/mu;
const ON_KEY = /^ {2}([a-z_]+):/u;
const WORD = /[a-z_]+/gu;

/** Check names defined by each workflow's jobs: [{ file, job, name }]. */
export function jobChecks(file, text) {
  const start = JOBS_LINE.exec(text);
  if (!start) {
    return [];
  }
  const jobs = [];
  for (const line of text.slice(start.index).split("\n").slice(1)) {
    if (TOP_LEVEL_KEY.test(line)) {
      break;
    }
    const key = JOB_KEY.exec(line);
    if (key) {
      jobs.push({ file, job: key[1], name: key[1] });
      continue;
    }
    const name = JOB_NAME.exec(line);
    if (name && jobs.length > 0) {
      const raw = name[1];
      jobs.at(-1).name = QUOTED.test(raw)
        ? raw.replace(QUOTED, "$2")
        : raw.replace(TRAILING_COMMENT, "");
    }
  }
  return jobs;
}

/** The events a workflow runs on, read from its top-level `on:`. */
export function workflowTriggers(text) {
  const start = ON_BLOCK.exec(text);
  if (!start) {
    return [];
  }
  if (start[1] !== "") {
    return start[1].replace(TRAILING_COMMENT, "").match(WORD) ?? [];
  }
  const keys = [];
  for (const line of text.slice(start.index).split("\n").slice(1)) {
    if (TOP_LEVEL_KEY.test(line)) {
      break;
    }
    const key = ON_KEY.exec(line);
    if (key) {
      keys.push(key[1]);
    }
  }
  return keys;
}

/** "merge_group" for a workflow that runs only on the merge queue, else "events". */
export function triggerFamily(text) {
  const triggers = workflowTriggers(text);
  return triggers.length > 0 && triggers.every((t) => t === "merge_group")
    ? "merge_group"
    : "events";
}

function allJobChecks() {
  const dir = new URL(".github/workflows/", ROOT);
  return readdirSync(dir)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .sort()
    .flatMap((name) => {
      const text = readFileSync(new URL(name, dir), "utf8");
      const family = triggerFamily(text);
      return jobChecks(name, text).map((job) => ({ ...job, family }));
    });
}

function requiredContexts() {
  const rulesets = JSON.parse(
    readFileSync(new URL("infra/github/rulesets.json", ROOT), "utf8")
  );
  const found = [];
  for (const ruleset of rulesets) {
    for (const rule of ruleset.rules) {
      for (const check of rule.parameters?.required_status_checks ?? []) {
        found.push({ ruleset: ruleset.name, context: check.context });
      }
    }
  }
  return found;
}

test("the parser reads names, keys, quotes and stops at the next top-level key", () => {
  const text = [
    "name: x",
    "jobs:",
    "  a:",
    "    name: Alpha # note",
    "    runs-on: x",
    "  b:",
    '    name: "Beta # one"',
    "  c:",
    "    runs-on: x",
    "env:",
    "  d:",
    "    name: Not a job",
  ].join("\n");
  assert.deepEqual(
    jobChecks("f.yml", text).map((j) => j.name),
    ["Alpha", "Beta # one", "c"]
  );
});

test("the rulesets require checks, and every one is read", () => {
  const contexts = requiredContexts();
  assert.ok(contexts.length >= 10, "expected the dev, staging and main checks");
  for (const name of ["dev", "staging", "main"]) {
    assert.ok(
      contexts.some((c) => c.ruleset.toLowerCase().includes(name)),
      `no required checks found for ${name}`
    );
  }
});

/** Problems for each required context: defined nowhere, or twice in one family. */
export function definitionProblems(contexts, jobs) {
  const problems = [];
  for (const { ruleset, context } of contexts) {
    const defined = jobs.filter((job) => job.name === context);
    const list = defined.map((job) => `${job.file}#${job.job}`).join(", ");
    if (defined.length === 0) {
      problems.push(`${ruleset}: "${context}" is defined by 0 job(s)`);
    }
    for (const family of ["events", "merge_group"]) {
      const inFamily = defined.filter((job) => job.family === family);
      if (inFamily.length > 1) {
        problems.push(
          `${ruleset}: "${context}" is defined by ${inFamily.length} ${family} job(s): ${list}`
        );
      }
    }
  }
  return problems;
}

test("every required check is defined by exactly one job per trigger family (#3522)", () => {
  assert.deepEqual(definitionProblems(requiredContexts(), allJobChecks()), []);
});

test("trigger families: merge_group-only workflows are their own family", () => {
  const only = "on:\n  merge_group:\n    types: [checks_requested]\njobs:\n";
  const both = "on:\n  pull_request:\n  merge_group:\njobs:\n";
  assert.equal(triggerFamily(only), "merge_group");
  assert.equal(triggerFamily(both), "events");
  assert.equal(triggerFamily("on: merge_group\njobs:\n"), "merge_group");
  assert.equal(triggerFamily("on: [push, merge_group]\njobs:\n"), "events");
  assert.equal(triggerFamily("name: x\n"), "events");
});

test("one job per family passes; a duplicate in a family or a missing job fails", () => {
  const contexts = [{ ruleset: "Protect dev", context: "Apply risk tier" }];
  const job = (file, family) => ({
    family,
    file,
    job: "risk",
    name: "Apply risk tier",
  });
  assert.deepEqual(
    definitionProblems(contexts, [
      job("a.yml", "events"),
      job("b.yml", "merge_group"),
    ]),
    []
  );
  assert.deepEqual(definitionProblems(contexts, [job("a.yml", "events")]), []);
  assert.equal(
    definitionProblems(contexts, [
      job("a.yml", "events"),
      job("c.yml", "events"),
    ]).length,
    1
  );
  assert.equal(
    definitionProblems(contexts, [
      job("a.yml", "merge_group"),
      job("b.yml", "merge_group"),
    ]).length,
    1
  );
  assert.equal(definitionProblems(contexts, []).length, 1);
});
