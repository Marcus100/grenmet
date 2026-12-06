#!/usr/bin/env node
// Issue picker for factory-run and builders: sprint work first.
// Order: the current sprint milestone (the open "Sprint N" milestone with the
// nearest due date), then failures and bugs, then everything else. An issue
// outside the sprint is taken only when the sprint has nothing ready or the
// issue is an emergency; the reason is printed so the run record shows why.
//
// Usage: node scripts/agents/pick-issue.mjs [--limit 2] [--repo Marcus100/grenmet]
// Reads open `ready-for-agent` issues through `gh`; prints JSON
// { sprint, picks: [{ number, title, group, reason }] }.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SPRINT_TITLE = /^Sprint \d+$/u;
export const FAILURE_LABELS = new Set([
  "staging-smoke",
  "bug",
  "security",
  "area:security",
  "incident",
]);
// Production broken or data at risk. "Owner asked" has no label: the owner
// names such issues directly.
export const EMERGENCY_LABELS = new Set(["incident"]);
const DEFAULT_REPO = "Marcus100/grenmet";
const DEFAULT_LIMIT = 2;
const FAR_FUTURE = Number.POSITIVE_INFINITY;

export function currentSprint(milestones) {
  const open = milestones.filter(
    (m) => m.state !== "closed" && SPRINT_TITLE.test(m.title ?? "")
  );
  const due = (m) => (m.due_on ? Date.parse(m.due_on) : FAR_FUTURE);
  open.sort((a, b) => due(a) - due(b) || a.title.localeCompare(b.title));
  return open[0] ?? null;
}

const labelNames = (issue) => (issue.labels ?? []).map((l) => l.name ?? l);

function classify(issue, sprint) {
  const labels = labelNames(issue);
  const inSprint = Boolean(sprint) && issue.milestone?.title === sprint.title;
  const failure = labels.some((l) => FAILURE_LABELS.has(l));
  const emergency = labels.find((l) => EMERGENCY_LABELS.has(l));
  return { emergency, failure, inSprint };
}

export function pickIssues(issues, milestones, { limit = DEFAULT_LIMIT } = {}) {
  const sprint = currentSprint(milestones);
  const rows = issues.map((issue) => ({ issue, ...classify(issue, sprint) }));
  const rank = (r) => {
    if (r.emergency) return 0;
    if (r.inSprint) return r.failure ? 1 : 2;
    return r.failure ? 3 : 4;
  };
  rows.sort((a, b) => rank(a) - rank(b) || a.issue.number - b.issue.number);
  const sprintReady = rows.some((r) => r.inSprint);
  const picks = rows.slice(0, limit).map((r) => {
    let group = "other";
    let reason = "outside the sprint: no sprint issue is ready";
    if (r.emergency) {
      group = "emergency";
      reason = `outside the sprint: labelled ${r.emergency}`;
    } else if (r.inSprint) {
      group = "sprint";
      reason = `in ${sprint.title}${r.failure ? " (failure or bug first)" : ""}`;
    } else if (sprintReady) {
      reason = "outside the sprint: sprint issues are used up for this pass";
    } else if (r.failure) {
      reason =
        "outside the sprint: failure or bug, and no sprint issue is ready";
    }
    return {
      group,
      number: r.issue.number,
      reason,
      title: r.issue.title,
    };
  });
  return { picks, sprint: sprint?.title ?? null };
}

function defaultGh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`gh ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

export function pickFromGithub({
  gh = defaultGh,
  repo = DEFAULT_REPO,
  limit,
} = {}) {
  const milestones = JSON.parse(
    gh([
      "api",
      "--paginate",
      `repos/${repo}/milestones?state=open&per_page=100`,
    ])
  );
  const issues = JSON.parse(
    gh([
      "api",
      "--paginate",
      `repos/${repo}/issues?labels=ready-for-agent&state=open&per_page=100`,
    ])
  ).filter((i) => !i.pull_request);
  return pickIssues(issues, milestones, { limit });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const limit = Number(flag("--limit") ?? DEFAULT_LIMIT);
  const result = pickFromGithub({
    limit,
    repo: flag("--repo") ?? DEFAULT_REPO,
  });
  console.log(JSON.stringify(result, null, 2));
}
