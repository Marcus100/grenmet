#!/usr/bin/env node
// Share of closed issues and merged PRs that belonged to the sprint milestone
// of a date range (the "Sprint N" milestone due inside the range). For the
// Sunday review and the sprint retro.
//
// Usage: node scripts/agents/sprint-share.mjs --from 2026-11-30 --to 2026-12-06
//          [--repo Marcus100/grenmet]

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SPRINT_TITLE = /^Sprint \d+$/u;
const DEFAULT_REPO = "Marcus100/grenmet";
const PERCENT = 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

export function sprintForRange(milestones, from, to) {
  return (
    milestones.find(
      (m) =>
        SPRINT_TITLE.test(m.title ?? "") &&
        m.due_on &&
        m.due_on.slice(0, 10) >= from &&
        m.due_on.slice(0, 10) <= to
    ) ?? null
  );
}

function tally(items, sprint) {
  const total = items.length;
  const inSprint = sprint
    ? items.filter((i) => i.milestone?.title === sprint.title).length
    : 0;
  return {
    inSprint,
    share: total === 0 ? null : Math.round((inSprint / total) * PERCENT),
    total,
  };
}

export function sprintShare({ milestones, issues, prs, from, to }) {
  const sprint = sprintForRange(milestones, from, to);
  return {
    from,
    issues: tally(issues, sprint),
    prs: tally(prs, sprint),
    sprint: sprint?.title ?? null,
    to,
  };
}

function defaultGh(args) {
  const r = spawnSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`gh ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

const lines = (text) =>
  text
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));

export function shareFromGithub({
  gh = defaultGh,
  repo = DEFAULT_REPO,
  from,
  to,
}) {
  if (!(DATE.test(from ?? "") && DATE.test(to ?? "")))
    throw new Error("--from and --to must be YYYY-MM-DD");
  const milestones = JSON.parse(
    gh(["api", "--paginate", `repos/${repo}/milestones?state=all&per_page=100`])
  );
  const search = (qualifier) =>
    lines(
      gh([
        "api",
        "--paginate",
        `search/issues?q=repo:${repo}+${qualifier}&per_page=100`,
        "--jq",
        ".items[] | {number, milestone: (.milestone | if . then {title} else null end)}",
      ])
    );
  return sprintShare({
    from,
    issues: search(`is:issue+is:closed+closed:${from}..${to}`),
    milestones,
    prs: search(`is:pr+is:merged+merged:${from}..${to}`),
    to,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const r = shareFromGithub({
    from: flag("--from"),
    repo: flag("--repo") ?? DEFAULT_REPO,
    to: flag("--to"),
  });
  const fmt = (t) => `${t.inSprint}/${t.total} (${t.share ?? "n/a"}%)`;
  console.log(
    `${r.sprint ?? "no sprint milestone"} ${r.from}..${r.to}: issues ${fmt(r.issues)}, PRs ${fmt(r.prs)}`
  );
}
