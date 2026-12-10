// A job that reads a secret must declare a branch-locked environment, so that
// someone who can dispatch an old workflow file on an old ref cannot read the
// secret (#3436). Repository-level secrets are reachable from every ref.
// Runbook: docs/operations/secrets-to-environments.md
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const WORKFLOWS = new URL("../../.github/workflows/", import.meta.url);
const JOB_START = /^ {2}([\w-]+):\s*$/u;
const JOBS_KEY = /^jobs:\s*$/u;
const TOP_KEY = /^[\w-]+:/u;
const ENVIRONMENT = /^ {4}environment:/u;
const SECRET_REF = /secrets\.([A-Za-z0-9_]+)/gu;

// Accepted at repository level. Each is read by jobs that run on pull_request
// (or by workflow_call from them), which a branch-locked environment cannot
// serve. The reasons are in docs/operations/secrets-to-environments.md.
export const ALLOWED = new Map([
  ["GITHUB_TOKEN", "issued per run, scoped by the job's permissions"],
  ["DOCKERHUB_USERNAME", "pull-request jobs log in to avoid Docker Hub limits"],
  ["DOCKERHUB_TOKEN", "pull-request jobs log in to avoid Docker Hub limits"],
  [
    "TURBO_REMOTE_CACHE_SIGNATURE_KEY",
    "CI jobs on push; blanked on pull_request",
  ],
  [
    "SMOKESHOW_AUTH_KEY",
    "coverage status for pull requests; not set today, so the step skips",
  ],
]);

function jobsOf(source) {
  const jobs = [];
  let inJobs = false;
  let current = null;
  for (const line of source.split("\n")) {
    if (JOBS_KEY.test(line)) {
      inJobs = true;
      continue;
    }
    if (inJobs && TOP_KEY.test(line)) {
      inJobs = false;
    }
    if (!inJobs) {
      continue;
    }
    const start = JOB_START.exec(line);
    if (start) {
      current = { name: start[1], hasEnvironment: false, secrets: new Set() };
      jobs.push(current);
      continue;
    }
    if (!current) {
      continue;
    }
    if (ENVIRONMENT.test(line)) {
      current.hasEnvironment = true;
    }
    if (!line.trimStart().startsWith("#")) {
      for (const match of line.matchAll(SECRET_REF)) {
        current.secrets.add(match[1]);
      }
    }
  }
  return jobs;
}

test("jobs using non-allowlisted secrets declare an environment", () => {
  const offenders = [];
  for (const file of readdirSync(WORKFLOWS).filter((f) => f.endsWith(".yml"))) {
    const source = readFileSync(new URL(file, WORKFLOWS), "utf8");
    for (const job of jobsOf(source)) {
      const unlocked = [...job.secrets].filter((s) => !ALLOWED.has(s));
      if (unlocked.length > 0 && !job.hasEnvironment) {
        offenders.push(`${file} › ${job.name}: ${unlocked.join(", ")}`);
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "Add `environment:` to these jobs, or document the secret as accepted at repository level (#3436)"
  );
});

test("the moved secrets stay behind their environments", () => {
  const expected = {
    "staging-smoke.yml": ["smoke", "journeys"],
    "image-scan-daily.yml": ["publish"],
    "environment-settings-drift.yml": ["check"],
    "live-contract.yml": ["sweep"],
  };
  for (const [file, names] of Object.entries(expected)) {
    const jobs = jobsOf(readFileSync(new URL(file, WORKFLOWS), "utf8"));
    for (const name of names) {
      const job = jobs.find((j) => j.name === name);
      assert.ok(job?.hasEnvironment, `${file} › ${name} needs an environment`);
    }
  }
});

test("the allowlist names only secrets that some workflow reads", () => {
  const all = readdirSync(WORKFLOWS)
    .filter((f) => f.endsWith(".yml"))
    .map((f) => readFileSync(new URL(f, WORKFLOWS), "utf8"))
    .join("\n");
  for (const name of ALLOWED.keys()) {
    assert.ok(all.includes(`secrets.${name}`), `${name} is not used; drop it`);
  }
});
