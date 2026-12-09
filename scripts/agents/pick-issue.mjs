#!/usr/bin/env node
// Issue picker for factory-run and builders: sprint work first.
// It only ORDERS a candidate list it is given; it never fetches candidates.
// factory-run step 1 applies the trust filters (trusted labeler, allowed area
// label, no agent-claimed, no open agent PR) and passes the survivors.
// Order: emergency (`incident`), then the current sprint milestone (the open
// "Sprint N" milestone with the nearest due date), then outside it; inside
// each group failures first, then friction, then the rest in
// docs/exec-plans/backlog-queue.md order (unlisted issues after, by number).
// An issue outside the sprint prints why it was taken.
//
// Usage: node scripts/agents/pick-issue.mjs --candidates 12,34,56 [--limit 2]
//          [--repo owner/name] [--queue docs/exec-plans/backlog-queue.md]
//        echo '[12,34]' | node scripts/agents/pick-issue.mjs --candidates -
// Prints JSON { sprint, picks: [{ number, title, group, reason }] }.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GRENMET_REPO } from "../lib/repo.mjs";

const SPRINT_TITLE = /^Sprint \d+$/u;
export const FAILURE_LABELS = new Set([
  "staging-smoke",
  "ci-health",
  "bug",
  "security",
  "area:security",
  "incident",
]);
// Production broken or data at risk. "Owner asked" has no label: the owner
// names such issues directly.
export const FRICTION_LABELS = new Set(["friction"]);
export const EMERGENCY_LABELS = new Set(["incident"]);
const DEFAULT_REPO = GRENMET_REPO;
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
  const friction = labels.some((l) => FRICTION_LABELS.has(l));
  const emergency = labels.find((l) => EMERGENCY_LABELS.has(l));
  return { emergency, failure, friction, inSprint };
}

const QUEUE_ITEM = /^- \[ \] #(\d+)/gmu;

export function parseQueue(markdown) {
  return [...markdown.matchAll(QUEUE_ITEM)].map((m) => Number(m[1]));
}

// `issues` are the candidates (already filtered by factory-run step 1); the
// picker never looks outside them.
export function pickIssues(
  issues,
  milestones,
  { limit = DEFAULT_LIMIT, queue = [] } = {}
) {
  const sprint = currentSprint(milestones);
  const rows = issues.map((issue) => ({ issue, ...classify(issue, sprint) }));
  const queuePos = (n) => {
    const i = queue.indexOf(n);
    return i === -1 ? FAR_FUTURE : i;
  };
  const kind = (r) => {
    if (r.failure) return 0;
    if (r.friction) return 1;
    return 2;
  };
  const rank = (r) => {
    if (r.emergency) return 0;
    return (r.inSprint ? 1 : 4) + kind(r);
  };
  const compare = (a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank) return byRank;
    if (kind(a) === 2) {
      const qa = queuePos(a.issue.number);
      const qb = queuePos(b.issue.number);
      if (qa !== qb) return qa < qb ? -1 : 1;
    }
    return a.issue.number - b.issue.number;
  };
  rows.sort(compare);
  const sprintReady = rows.some((r) => r.inSprint);
  const picks = rows.slice(0, limit).map((r) => {
    let group = "other";
    let reason = "outside the sprint: no sprint issue is ready";
    if (r.emergency) {
      group = "emergency";
      reason = `outside the sprint: labelled ${r.emergency}`;
    } else if (r.inSprint) {
      group = "sprint";
      reason = `in ${sprint.title}`;
    } else if (sprintReady) {
      reason = "outside the sprint: sprint issues are used up for this pass";
    }
    if (r.failure) reason += " (failure)";
    else if (r.friction) reason += " (friction)";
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

// `gh api --paginate --slurp` prints one array of pages; flatten it.
export const flattenPages = (text) => JSON.parse(text).flat();

export function pickFromGithub({
  gh = defaultGh,
  repo = DEFAULT_REPO,
  candidates,
  limit,
  queue = [],
} = {}) {
  if (!Array.isArray(candidates))
    throw new Error(
      "candidates are required: the picker never fetches its own"
    );
  if (candidates.length === 0) return { picks: [], sprint: null };
  const milestones = flattenPages(
    gh([
      "api",
      "--paginate",
      "--slurp",
      `repos/${repo}/milestones?state=open&per_page=100`,
    ])
  );
  const issues = candidates
    .map((n) => JSON.parse(gh(["api", `repos/${repo}/issues/${n}`])))
    .filter((i) => !i.pull_request && i.state !== "closed");
  return pickIssues(issues, milestones, { limit, queue });
}

export function parseCandidates(value, stdin) {
  const raw = value === "-" ? stdin() : value;
  const list = raw.trim().startsWith("[")
    ? JSON.parse(raw)
    : raw.split(",").filter((p) => p.trim() !== "");
  const numbers = list.map(Number);
  if (!numbers.every((n) => Number.isInteger(n) && n > 0))
    throw new Error("candidates must be positive issue numbers");
  return numbers;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const given = flag("--candidates");
  if (given === undefined) {
    console.error("pick-issue: --candidates <numbers|-> is required");
    process.exit(2);
  }
  const queuePath = flag("--queue") ?? "docs/exec-plans/backlog-queue.md";
  let queue = [];
  try {
    queue = parseQueue(readFileSync(queuePath, "utf8"));
  } catch {
    queue = [];
  }
  const result = pickFromGithub({
    candidates: parseCandidates(given, () => readFileSync(0, "utf8")),
    limit: Number(flag("--limit") ?? DEFAULT_LIMIT),
    queue,
    repo: flag("--repo") ?? DEFAULT_REPO,
  });
  console.log(JSON.stringify(result, null, 2));
}
