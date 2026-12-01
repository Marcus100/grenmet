#!/usr/bin/env node
// One merge gate for a PR into dev. CI, CodeRabbit, the Claude reviewers and
// Codex each leave their result on GitHub; this reads all of them for the PR's
// current head and says, one line per check, whether an agent may merge.
//
//   node scripts/agents/review-gate.mjs <pr-number> [--sha <full head sha>]
//
// Exit 0: every check passed, merge with --match-head-commit <head>.
// Exit 1: at least one FAIL (or the gate could not read GitHub).
// Exit 3: OWNER-MERGE, the PR touches enforcement or agent-rules files; stop.
//         It wins over exit 1; any FAIL lines are still printed for the owner.
// Exit 2: bad arguments.
//
// Read-only: REST endpoints through `gh api` only (no GraphQL, which the
// safety hook blocks for agents, and no writes of any kind).

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  findBlockedPattern,
  missingReviewLines,
} from "../../.claude/hooks/block-dangerous-git.mjs";
import { riskTier } from "../guardrails/risk-tier.mjs";
import { requiredContexts } from "./pr-queue.mjs";

export const REPO = "Marcus100/grenmet";
export const EXIT_FAIL = 1;
export const EXIT_OWNER_MERGE = 3;
const FULL_SHA = /^[0-9a-f]{40}$/iu;
const GATE_CHECKS = ["CI Success", "Build Web Apps"];
const RISK_RANK = { low: 0, standard: 1, high: 2 };
const CODERABBIT = "coderabbitai[bot]";
const BLOCKING_SEVERITIES = new Set(["critical", "major"]);
const SEVERITY = /\b(Critical|Major|Minor|Trivial|Nitpick)\b/iu;
const FIXED_IN = /\bFixed in `?([0-9a-f]{7,40})\b/iu;
const DECLINED = /^\s*(?:Not applicable|Won['’]t fix):\s*\S.{2,}/iu;
const REVIEW_HEADING = /fresh-context review|review record|delta review/iu;
const NAMES_REVIEWER = /\b[\w-]*reviewer\b/iu;
const VERDICT = /Verdict:\s*([^\n]*)/iu;
const CLEAN_VERDICT = /^\W*(?:no blocking|no open|approve|clean|pass)/iu;
const CODEX_HEADING = /Cross-family review: Codex/iu;
const CODEX_APP = /codex/iu;
const CO_AUTHOR = /^Co-Authored-By:/imu;
const OWNER_ONLY_MESSAGE = /an enforcement file/u;
const AGENT_RULES_MESSAGE = /without both review lines/u;
const BOT_LOGIN = /\[bot\]$/u;
const RISK_LABEL = /^risk:(low|standard|high)$/u;
const BOLD_LINE = /^\*\*[^<*][^*]*\*\*$/u;
const PR_NUMBER = /^\d+$/u;
const PASSING_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

const isBot = (user) =>
  user?.type === "Bot" || BOT_LOGIN.test(user?.login ?? "");
const has = (text, sha) =>
  typeof text === "string" && text.toLowerCase().includes(sha.toLowerCase());
const short = (sha) => (sha ?? "").slice(0, 9);

/** A `gh api` reader. Pages are slurped and flattened; nothing is written. */
export function makeApi(exec = execFileSync) {
  return (path, { paginate = false } = {}) => {
    const args = ["api", path, ...(paginate ? ["--paginate", "--slurp"] : [])];
    const text = exec("gh", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const data = JSON.parse(text);
    if (!paginate) return data;
    return data.flatMap((page) =>
      Array.isArray(page) ? page : (page.check_runs ?? [page])
    );
  };
}

/** Everything the checks need, read once for one PR. */
export function loadPull(number, api) {
  const base = `repos/${REPO}`;
  const pull = api(`${base}/pulls/${number}`);
  const head = pull.head.sha;
  const list = (path) =>
    api(`${base}/${path}?per_page=100`, { paginate: true });
  const compared = new Map();
  return {
    number,
    pull,
    head,
    files: list(`pulls/${number}/files`),
    commits: list(`pulls/${number}/commits`),
    issueComments: list(`issues/${number}/comments`),
    reviews: list(`pulls/${number}/reviews`),
    reviewComments: list(`pulls/${number}/comments`),
    checkRuns: list(`commits/${head}/check-runs`),
    statuses: api(`${base}/commits/${head}/status?per_page=100`).statuses ?? [],
    /** Paths changed from `sha` to the head, or null when GitHub can't say. */
    changedSince(sha) {
      if (!compared.has(sha)) {
        let paths = null;
        try {
          const diff = api(`${base}/compare/${sha}...${head}`);
          paths = new Set(
            (diff.files ?? []).flatMap((file) =>
              [file.filename, file.previous_filename].filter(Boolean)
            )
          );
        } catch {
          paths = null;
        }
        compared.set(sha, paths);
      }
      return compared.get(sha);
    },
  };
}

export function filePaths(files) {
  return [
    ...new Set(
      files.flatMap((file) =>
        [file.filename, file.previous_filename].filter(
          (path) => typeof path === "string" && path.length > 0
        )
      )
    ),
  ];
}

const result = (name, status, summary, details = []) => ({
  details,
  name,
  status,
  summary,
});

// 1. Head: everything below is pinned to this sha.
export function checkHead(data, expectedSha) {
  const { pull, head } = data;
  const state = pull.merged_at ? "merged" : pull.state;
  const where = `${head} (${state}, base ${pull.base.ref})`;
  if (pull.base.ref !== "dev")
    return result("head", "FAIL", `${where}: agents merge into dev only`);
  if (expectedSha && expectedSha.toLowerCase() !== head.toLowerCase())
    return result(
      "head",
      "FAIL",
      `${where}: you asked about ${expectedSha}; review and pin the current head`
    );
  if (state === "closed")
    return result("head", "FAIL", `${where}: PR is closed without a merge`);
  if (pull.draft) return result("head", "FAIL", `${where}: PR is a draft`);
  return result("head", "PASS", where);
}

function latestRun(runs) {
  return runs.reduce((latest, run) => (run.id > latest.id ? run : latest));
}

/** "pass" | "fail" | "pending" | "missing" for one required check name. */
export function checkOutcome(name, checkRuns, statuses) {
  const runs = checkRuns.filter((run) => run.name === name);
  if (runs.length > 0) {
    const run = latestRun(runs);
    if (run.status !== "completed") return "pending";
    return PASSING_CONCLUSIONS.has(run.conclusion) ? "pass" : "fail";
  }
  const status = statuses.find((entry) => entry.context === name);
  if (!status) return "missing";
  if (status.state === "success") return "pass";
  return status.state === "pending" ? "pending" : "fail";
}

// 2. CI: the ruleset's required checks plus the two gate jobs, on the head.
export function checkCi(data, required = requiredContexts()) {
  const names = [...new Set([...(required ?? []), ...GATE_CHECKS])].sort();
  const problems = names
    .map((name) => [name, checkOutcome(name, data.checkRuns, data.statuses)])
    .filter(([, outcome]) => outcome !== "pass")
    .map(([name, outcome]) => `${name}: ${outcome}`);
  const details = [];
  if (required === null)
    details.push(
      "required checks unknown (infra/github/rulesets.json unreadable)"
    );
  const otherFailures = data.checkRuns
    .filter((run) => !names.includes(run.name))
    .filter((run) => run.status === "completed")
    .filter((run) => !PASSING_CONCLUSIONS.has(run.conclusion))
    .map((run) => run.name);
  if (otherFailures.length > 0)
    details.push(
      `INFO non-required checks not green: ${[...new Set(otherFailures)].join(", ")}`
    );
  if (problems.length > 0 || required === null)
    return result(
      "ci",
      "FAIL",
      `${problems.length} of ${names.length} required checks not green on ${short(data.head)}`,
      [...problems, ...details]
    );
  return result(
    "ci",
    "PASS",
    `${names.length} required checks green on ${short(data.head)}`,
    details
  );
}

export function riskLabel(labels) {
  const tiers = labels
    .map((label) => RISK_LABEL.exec(label.name)?.[1])
    .filter(Boolean);
  if (tiers.length === 0) return null;
  return tiers.reduce((top, tier) =>
    RISK_RANK[tier] > RISK_RANK[top] ? tier : top
  );
}

// 3. Risk tier: the label is at least what the paths say.
export function checkRiskTier(data) {
  const computed = riskTier(filePaths(data.files));
  const label = riskLabel(data.pull.labels ?? []);
  const reasons = computed.reasons.slice(0, 5);
  if (label === null)
    return result(
      "risk-tier",
      "FAIL",
      `no risk:* label; the paths say risk:${computed.tier}`,
      reasons
    );
  if (RISK_RANK[label] < RISK_RANK[computed.tier])
    return result(
      "risk-tier",
      "FAIL",
      `label risk:${label} is below the computed risk:${computed.tier}`,
      reasons
    );
  return result(
    "risk-tier",
    "PASS",
    `label risk:${label}, paths say risk:${computed.tier}`
  );
}

/** Human-written comments and review bodies, oldest first. */
function humanRecords(data) {
  return [
    ...data.issueComments.map((comment) => ({
      at: comment.created_at,
      body: comment.body ?? "",
      url: comment.html_url,
      user: comment.user,
    })),
    ...data.reviews.map((review) => ({
      at: review.submitted_at,
      body: review.body ?? "",
      url: review.html_url,
      user: review.user,
    })),
  ]
    .filter((record) => !isBot(record.user))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function firstLine(body) {
  return (
    body
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith("<!--")) ?? ""
  ).slice(0, 140);
}

// 4. Fresh-context review naming a reviewer and the full head sha.
export function checkFreshReview(data) {
  const records = humanRecords(data).filter(
    (record) =>
      has(record.body, data.head) &&
      REVIEW_HEADING.test(record.body) &&
      NAMES_REVIEWER.test(record.body)
  );
  if (records.length === 0)
    return result(
      "fresh-review",
      "FAIL",
      `no review comment names a reviewer and head ${data.head}`
    );
  const latest = records.at(-1);
  const verdict = VERDICT.exec(latest.body)?.[1]?.trim();
  if (verdict && !CLEAN_VERDICT.test(verdict))
    return result(
      "fresh-review",
      "FAIL",
      `latest review of the head says "Verdict: ${verdict.slice(0, 80)}"`,
      [latest.url]
    );
  return result("fresh-review", "PASS", firstLine(latest.body), [latest.url]);
}

// 5. risk:high: Security line in the body and a Codex cross-family review.
export function checkHighRisk(data) {
  if (riskLabel(data.pull.labels ?? []) !== "high")
    return result("high-risk", "SKIP", "not risk:high");
  const problems = [];
  const missing = missingReviewLines(data.pull.body ?? "", data.head);
  const security = missing.find((line) => line.startsWith("Security review"));
  if (security) problems.push(`PR body lacks, alone on its line: ${security}`);
  const codexComment = humanRecords(data).some(
    (record) => CODEX_HEADING.test(record.body) && has(record.body, data.head)
  );
  const codexApp = data.reviews.some(
    (review) =>
      isBot(review.user) &&
      CODEX_APP.test(review.user.login) &&
      review.commit_id === data.head
  );
  if (!(codexComment || codexApp))
    problems.push(
      `no "Cross-family review: Codex" comment (or Codex app review) for ${data.head}`
    );
  if (problems.length > 0)
    return result(
      "high-risk",
      "FAIL",
      `${problems.length} risk:high review missing`,
      problems
    );
  return result(
    "high-risk",
    "PASS",
    "Security review line and Codex review both name the head"
  );
}

/** "critical" | "major" | "minor" | "trivial" | "nitpick" | "unknown". */
export function severity(body) {
  const header = (body ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("<!--"))
    .slice(0, 2)
    .join(" ")
    .replace(/<[^>]*>/gu, " ");
  return SEVERITY.exec(header)?.[1]?.toLowerCase() ?? "unknown";
}

function findingTitle(body) {
  const bold = (body ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => BOLD_LINE.test(line))
    .at(0);
  return (bold ?? "").replace(/\*\*/gu, "").slice(0, 90);
}

/** How a CodeRabbit finding was answered, or null when it was not. */
export function answer(finding, data) {
  const commits = data.commits.map((commit) => commit.sha.toLowerCase());
  const replies = data.reviewComments.filter(
    (reply) =>
      reply.in_reply_to_id === finding.id &&
      !isBot(reply.user) &&
      String(reply.created_at) >= String(finding.created_at)
  );
  for (const reply of replies) {
    const fixed = FIXED_IN.exec(reply.body ?? "")?.[1]?.toLowerCase();
    if (fixed && commits.some((sha) => sha.startsWith(fixed)))
      return `fixed in ${short(fixed)}`;
    if (DECLINED.test(reply.body ?? "")) return firstLine(reply.body);
  }
  const outdated = finding.line === null || finding.position === null;
  if (outdated) {
    const since = finding.commit_id ?? finding.original_commit_id;
    const changed = since ? data.changedSince(since) : null;
    if (changed?.has(finding.path)) return "outdated, file changed since";
  }
  return null;
}

// 6. CodeRabbit: every Major or Critical inline finding is answered.
export function checkCodeRabbit(data) {
  const findings = data.reviewComments.filter(
    (comment) => comment.user?.login === CODERABBIT && !comment.in_reply_to_id
  );
  const unanswered = [];
  const info = [];
  const counts = {};
  for (const finding of findings) {
    const level = severity(finding.body);
    counts[level] = (counts[level] ?? 0) + 1;
    const how = answer(finding, data);
    const where = `${finding.path}:${finding.line ?? finding.original_line ?? "?"} (comment ${finding.id})`;
    const line = `${level} ${where} ${findingTitle(finding.body)}`.trim();
    if (BLOCKING_SEVERITIES.has(level)) {
      if (how === null) unanswered.push(line);
      else info.push(`INFO answered: ${line} -> ${how}`);
    } else if (how === null) info.push(`INFO ${line}`);
  }
  const tally = Object.entries(counts)
    .map(([level, count]) => `${count} ${level}`)
    .join(", ");
  const summary = `${findings.length} inline findings${tally ? ` (${tally})` : ""}`;
  if (unanswered.length > 0)
    return result(
      "coderabbit",
      "FAIL",
      `${unanswered.length} Major/Critical unanswered; ${summary}`,
      [...unanswered, ...info]
    );
  return result("coderabbit", "PASS", summary, info);
}

// 7. Commits: no co-author trailers (owner rule).
export function checkCommits(data) {
  const offenders = data.commits
    .filter((commit) => CO_AUTHOR.test(commit.commit?.message ?? ""))
    .map(
      (commit) => `${short(commit.sha)} ${firstLine(commit.commit.message)}`
    );
  if (offenders.length > 0)
    return result(
      "commits",
      "FAIL",
      `${offenders.length} commit(s) carry a Co-Authored-By trailer`,
      offenders
    );
  return result(
    "commits",
    "PASS",
    `${data.commits.length} commits, no co-author trailer`
  );
}

/**
 * Ask the safety hook itself how it would treat a merge of one path, so the
 * gate and the hook can never disagree about the owner-merge lists.
 * "owner" | "agent-rules" | "ordinary", or the hook's own message.
 */
export function classifyPath(path, head, find = findBlockedPattern) {
  const message = find(
    `gh pr merge 1 --repo ${REPO} --merge --match-head-commit ${head}`,
    {
      lookupBase: () => "dev",
      lookupBody: () => "",
      lookupFiles: () => [path],
      lookupHead: () => head,
    }
  );
  if (message === undefined) return "ordinary";
  if (OWNER_ONLY_MESSAGE.test(String(message))) return "owner";
  if (AGENT_RULES_MESSAGE.test(String(message))) return "agent-rules";
  return String(message);
}

// 8. Enforcement and agent-rules paths: the owner merges.
export function checkOwnerPaths(data, find = findBlockedPattern) {
  const groups = { "agent-rules": [], other: [], owner: [] };
  for (const path of filePaths(data.files)) {
    const kind = classifyPath(path, data.head, find);
    if (kind === "ordinary") continue;
    (groups[kind] ?? groups.other).push(
      kind in groups ? path : `${path}: ${kind}`
    );
  }
  if (groups.other.length > 0)
    return result(
      "owner-paths",
      "FAIL",
      "the safety hook refused paths for an unexpected reason",
      groups.other
    );
  const details = [
    ...groups.owner.map((path) => `enforcement: ${path}`),
    ...groups["agent-rules"].map((path) => `agent-rules: ${path}`),
  ];
  if (groups["agent-rules"].length > 0) {
    const missing = missingReviewLines(data.pull.body ?? "", data.head);
    for (const line of missing) details.push(`INFO body lacks: ${line}`);
  }
  if (details.length > 0)
    return result(
      "owner-paths",
      "OWNER-MERGE",
      "enforcement or agent-rules files changed; agents stop, the owner merges",
      details.slice(0, 30)
    );
  return result("owner-paths", "PASS", "no enforcement or agent-rules files");
}

function exitCodeFor(results) {
  if (results.some((entry) => entry.status === "OWNER-MERGE"))
    return EXIT_OWNER_MERGE;
  return results.some((entry) => entry.status === "FAIL") ? EXIT_FAIL : 0;
}

const VERDICTS = {
  [EXIT_FAIL]: () =>
    "BLOCKED: fix or answer every FAIL, then run the gate again",
  [EXIT_OWNER_MERGE]: () => "OWNER-MERGE: do not merge; tell the owner",
  0: (number, head) =>
    `MERGE OK: gh pr merge ${number} --repo ${REPO} --merge --match-head-commit ${head}`,
};

export function runGate(number, { api, expectedSha, required, find } = {}) {
  let data;
  try {
    data = loadPull(number, api ?? makeApi());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const report = [
      result(
        "load",
        "FAIL",
        `could not read PR #${number}: ${message.split("\n")[0]}`
      ),
    ];
    return { exitCode: EXIT_FAIL, results: report };
  }
  const checks = [
    () => checkHead(data, expectedSha),
    () => checkCi(data, required === undefined ? requiredContexts() : required),
    () => checkRiskTier(data),
    () => checkFreshReview(data),
    () => checkHighRisk(data),
    () => checkCodeRabbit(data),
    () => checkCommits(data),
    () => checkOwnerPaths(data, find),
  ];
  const results = checks.map((check, index) => {
    try {
      return check();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return result(
        `check-${index + 1}`,
        "FAIL",
        `could not check: ${message}`
      );
    }
  });
  return { exitCode: exitCodeFor(results), head: data.head, results };
}

export function render(number, { exitCode, head, results }) {
  const lines = [`review-gate PR #${number}${head ? ` head ${head}` : ""}`];
  for (const entry of results) {
    lines.push(
      `${entry.status.padEnd(11)} ${entry.name.padEnd(13)} ${entry.summary}`
    );
    for (const detail of entry.details)
      lines.push(`${" ".repeat(14)}- ${detail}`);
  }
  lines.push((VERDICTS[exitCode] ?? VERDICTS[EXIT_FAIL])(number, head));
  return lines.join("\n");
}

export function parseArgs(argv) {
  const [number, flag, sha] = argv;
  if (!PR_NUMBER.test(number ?? ""))
    throw new Error(
      "Usage: review-gate.mjs <pr-number> [--sha <full head sha>]"
    );
  if (flag !== undefined && !(flag === "--sha" && FULL_SHA.test(sha ?? "")))
    throw new Error("--sha takes the full 40-character head sha");
  return { expectedSha: sha, number: Number(number) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { number, expectedSha } = parseArgs(process.argv.slice(2));
    const outcome = runGate(number, { expectedSha });
    console.log(render(number, outcome));
    process.exitCode = outcome.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  }
}
