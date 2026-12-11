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
const JOBS_LINE = /^(?:"jobs"|'jobs'|jobs):[ \t]*(?:#.*)?$/mu;
const TOP_LEVEL_KEY = /^\S/u;
const JOB_KEY = /^ {2}([A-Za-z0-9_-]+):\s*(?:#.*)?$/u;
const JOB_NAME = /^ {4}name:\s*(.+?)\s*$/u;
const TRAILING_COMMENT = /\s+#.*$/u;
const QUOTED = /^(["'])(.*)\1$/u;
const ON_BLOCK = /^(?:"on"|'on'|on):[ \t]*(.*)$/mu;
const ON_BLOCKS = /^(?:"on"|'on'|on):/gmu;
// What a plain trigger list may contain; anything else (an anchor `&`, an
// alias `*`, a tag `!`, a colon, ...) is not read and counts as the ordinary family.
const PLAIN_TRIGGERS = /^[a-z_,\s[\]{}'"]*$/u;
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

const UNRECOGNISED = "?";
const COMMENT_START = /^#/u;
const BLOCK_KEY = /^( +)([A-Za-z_]+):/u;
const FLOW_OPEN = /[[{]/gu;
const FLOW_CLOSE = /[\]}]/gu;

/**
 * The events a workflow runs on, read from its top-level `on:`. Anything the
 * reader does not recognise (list items, quoted keys, an unclosed flow list)
 * is reported as "?", which counts as the ordinary family.
 */
export function workflowTriggers(text) {
  const start = ON_BLOCK.exec(text);
  if (!start) {
    return [];
  }
  if ((text.match(ON_BLOCKS) ?? []).length > 1) {
    return [UNRECOGNISED];
  }
  let rest = start[1].trim();
  if (COMMENT_START.test(rest)) {
    rest = "";
  }
  rest = rest.replace(TRAILING_COMMENT, "");
  if (rest !== "") {
    if (!PLAIN_TRIGGERS.test(rest)) {
      return [UNRECOGNISED];
    }
    const opens = (rest.match(FLOW_OPEN) ?? []).length;
    const closes = (rest.match(FLOW_CLOSE) ?? []).length;
    return opens === closes ? (rest.match(WORD) ?? []) : [UNRECOGNISED];
  }
  const keys = [];
  let indent;
  for (const line of text.slice(start.index).split("\n").slice(1)) {
    if (line.trim() === "" || COMMENT_START.test(line.trim())) {
      continue;
    }
    if (TOP_LEVEL_KEY.test(line)) {
      break;
    }
    const lead = line.length - line.trimStart().length;
    indent ??= lead;
    if (lead !== indent) {
      continue;
    }
    const key = BLOCK_KEY.exec(line);
    keys.push(key ? key[2] : UNRECOGNISED);
  }
  return keys.length > 0 ? keys : [UNRECOGNISED];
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
    if (defined.length > 0 && !defined.some((job) => job.family === "events")) {
      problems.push(
        `${ruleset}: "${context}" is defined only in merge_group workflows (pull requests would never get it): ${list}`
      );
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

test("trigger families: every misreadable form counts as the ordinary family", () => {
  const wf = (on) => `${on}\njobs:\n  a:\n    name: CI Success\n`;
  const events = [
    // merge_group listed first, then another event (the key order must not matter)
    "on:\n  merge_group:\n  pull_request:",
    "on:\n  merge_group:\n    types: [checks_requested]\n  pull_request:\n    branches: [dev]",
    "on:\n  merge_group:\n  push:",
    "on:\n  merge_group:\n  workflow_run:",
    "on:\n  merge_group:\n  workflow_call:",
    "on:\n  merge_group:\n  pull_request_target:",
    // a comment on the on: line above the real keys
    "on: # merge_group\n  pull_request:",
    "on: # merge_group\n  merge_group:\n  pull_request:",
    // block list, quoted keys, odd indent, unclosed flow forms
    "on:\n  - merge_group\n  - pull_request",
    'on:\n  "merge_group":\n  "pull_request":',
    "on:\n    merge_group:\n    pull_request:",
    "on: [merge_group,\n  pull_request]",
    "on: {merge_group: {},\n  pull_request: {}}",
    "on: [merge_group, pull_request]",
    "on: merge_group, push",
    // YAML features the reader does not follow: anchor, alias, tag, duplicate key
    "on: &merge_group\n  pull_request:",
    "on: &merge_group\n  push:",
    "on: *merge_group",
    "on: !!seq [merge_group]",
    "on: merge_group\non:\n  pull_request:",
    "on:\n  merge_group:\n'on':\n  pull_request:",
  ];
  for (const on of events) {
    assert.equal(triggerFamily(wf(on)), "events", on);
  }
  const jobsText = (jobs) =>
    `on:\n  pull_request:\n${jobs}\n  a:\n    name: CI Success\n`;
  for (const jobs of ["jobs:", "jobs: # note", '"jobs":', "'jobs':  # x"]) {
    assert.deepEqual(
      jobChecks("f.yml", jobsText(jobs)).map((j) => j.name),
      ["CI Success"],
      jobs
    );
  }
  const only = [
    "on:\n  merge_group:",
    "on:\n  merge_group:\n    types: [checks_requested]",
    "on: merge_group",
    "on: [merge_group]",
    "on: # note\n  merge_group:\n# comment\n\n    ",
  ];
  for (const on of only) {
    assert.equal(triggerFamily(wf(on)), "merge_group", on);
  }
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
    2 // two in one family, and none in the pull request family
  );
  assert.equal(definitionProblems(contexts, []).length, 1);
  // Only a merge_group job: pull requests would never receive the check.
  assert.equal(
    definitionProblems(contexts, [job("b.yml", "merge_group")]).length,
    1
  );
});
