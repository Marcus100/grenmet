import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { missingReviewLines } from "../../.claude/hooks/block-dangerous-git.mjs";
import { hasSecurityReview } from "../ops/promote-staging.mjs";
import {
  classifyPaths,
  clean,
  EXIT,
  evaluate,
  loadPull,
  parseArgs,
  render,
  reviewLineState,
  run,
  summariseChecks,
  summariseComments,
} from "./land.mjs";

const SCRIPT = fileURLToPath(new URL("./land.mjs", import.meta.url));
const HOOK = fileURLToPath(
  new URL("../../.claude/hooks/block-dangerous-git.mjs", import.meta.url)
);
const REPO = "Marcus100/grenmet";
const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const MERGED_AT = "2026-12-05T18:00:00Z";
const ORDINARY = "apps/web/gms/src/app/page.tsx";
const HIGH_RISK = "apps/api/fastapi/src/auth/service.py";
const SKILL = ".claude/skills/land/SKILL.md";
const OWNER_SCRIPT = "scripts/agents/land.mjs";

const READY = /^READY$/mu;
const MERGED = /^MERGED 2026-12-05T18:00:00Z$/mu;
const REFUSED = /^REFUSED: --merge only merges a READY pull request/mu;
const WAIT_RUNNING = /^WAIT: 1 check\(s\) still running: Build Web Apps$/mu;
const WAIT_STATE = /^WAIT: GitHub is still working out the merge state$/mu;
const WAIT_NONE = /^WAIT: no checks reported/mu;
const BLOCKED_FAILING = /^BLOCKED: 1 failing check\(s\): CI Success$/mu;
const BLOCKED_BASE = /^BLOCKED: the base is 'main', not 'dev'/mu;
const BLOCKED_STALE =
  /^BLOCKED: stale Security review line: it names b{40} but the head is a{40}/mu;
const BLOCKED_NO_LINE = /^BLOCKED: no Security review line for this head/mu;
const BLOCKED_INVALID =
  /^BLOCKED: no valid Security review line for this head \(1 such line\(s\) in the body/mu;
const BLOCKED_CONFLICT = /^BLOCKED: merge conflicts with dev$/mu;
const BLOCKED_DRAFT = /BLOCKED: the PR is a draft/u;
const BLOCKED_LABEL = /^BLOCKED: no risk:\* label/mu;
const BLOCKED_FILES = /changed-file list is unavailable/u;
const BLOCKED_STATE = /^BLOCKED: GitHub reports merge state BLOCKED/mu;
const BLOCKED_MERGED = /^BLOCKED: already merged/mu;
const BLOCKED_REPO =
  /^BLOCKED: the merge hook refuses: .*only marcus100\/grenmet/mu;
const OWNER_MERGE = /^OWNER-MERGE: scripts\/agents\/land\.mjs$/mu;
const ALSO_FAILING = /^Also: {5}1 failing check/mu;
const MERGE_FAILED = /^MERGE FAILED: head changed$/mu;
const NOT_MERGED = /^NOT MERGED: the PR state is OPEN/mu;
const SECRET = /do-not-print-this-body-text/u;
const USAGE = /Usage: node scripts\/agents\/land\.mjs/u;
const UNEXPECTED = /unexpected argument/u;
const NEEDS_NUMBER = /pull request number is needed/u;
const OWNER_LIST = /const OWNER_ONLY_PATHS = \[\n([\s\S]*?)\n\];/u;
const SAFETY_LIST = /const SAFETY_PATHS = \[\n([\s\S]*?)\n\];/u;
const PATTERN_LINE = /^\s*\/(.+)\/([a-z]*),$/u;
const HEAD_ROW = /^Head: {5}a{40}$/mu;
const CHECKS_ROW = /^Checks: {3}2 pass \(2 total\)$/mu;
const RISK_ROW = /^Risk: {5}label risk:standard/mu;
const PENDING_ROW = /^ {10}pending: Build Web Apps$/mu;
const REVIEW_STALE_ROW =
  /^Review: {3}needed \(risk:high\); line is STALE, names b{40}$/mu;
const REVIEW_PATHS_ROW =
  /^Review: {3}needed \(paths say risk:high\); no line in the body$/mu;
const AGENT_RULES_ROW =
  /agent rules \(need the review line\): \.claude\/skills\/land\/SKILL\.md/u;
const COMMENTS_ROW =
  /^Comments: 1 inline on this head \(1 replies, 1 on earlier heads\)$/mu;
const COMMENT_LINE =
  /- coderabbitai\[bot\] apps\/web\/gms\/src\/app\/page\.tsx:12 _Potential issue_ \| _Major_$/mu;
const REPO_RULE = /owner\/name/u;

const line = (reviewer, sha) =>
  `Security review: no open findings (${reviewer}, ${sha})`;

const check = (name, bucket) => ({
  bucket,
  name,
  state: bucket.toUpperCase(),
  workflow: "CI",
});
const GREEN = [check("CI Success", "pass"), check("Build Web Apps", "pass")];

function pull(overrides = {}) {
  return {
    baseRefName: "dev",
    body: "Summary.\n\ndo-not-print-this-body-text",
    changedFiles: 1,
    headRefOid: HEAD,
    isDraft: false,
    labels: [{ name: "risk:standard" }],
    mergedAt: null,
    mergeStateStatus: "CLEAN",
    number: 7,
    state: "OPEN",
    title: "fix(gms): tidy the page",
    ...overrides,
  };
}

/**
 * A fake `gh`: answers the reads land makes from one scenario, records every
 * call, and flips the PR to MERGED when the merge command runs.
 */
function fakeGh({
  pr = pull(),
  checks = GREEN,
  files = [ORDINARY],
  comments = [],
  mergeFails = false,
  mergeIgnored = false,
} = {}) {
  const calls = [];
  const state = { merged: false };
  const ok = (value) => ({
    status: 0,
    stderr: "",
    stdout: typeof value === "string" ? value : JSON.stringify(value),
  });
  const gh = (args) => {
    calls.push(args);
    const [group, action] = args;
    if (group === "pr" && action === "view")
      return ok(
        state.merged ? { ...pr, mergedAt: MERGED_AT, state: "MERGED" } : pr
      );
    if (group === "pr" && action === "checks")
      return checks === null
        ? {
            status: 1,
            stderr: "no checks reported on the 'x' branch",
            stdout: "",
          }
        : ok(checks);
    if (group === "pr" && action === "merge") {
      if (mergeFails)
        return { status: 1, stderr: "head changed\n", stdout: "" };
      state.merged = !mergeIgnored;
      return ok("");
    }
    if (group === "api" && action.endsWith("/comments?per_page=100"))
      return ok([comments]);
    if (group === "api" && action.endsWith("/files"))
      return files === null
        ? { status: 1, stderr: "boom", stdout: "" }
        : ok([files.map((filename) => ({ filename, status: "modified" }))]);
    if (group === "api" && args.includes(".changed_files"))
      return ok(String(files?.length ?? 0));
    return { status: 1, stderr: `unexpected gh ${args.join(" ")}`, stdout: "" };
  };
  return { calls, gh };
}

function land(argv, scenario) {
  const { calls, gh } = fakeGh(scenario);
  const out = [];
  const waits = [];
  const exitCode = run(argv, {
    gh,
    log: (text) => out.push(text),
    wait: () => waits.push(1),
  });
  const merges = calls.filter(
    ([group, action]) => group === "pr" && action === "merge"
  );
  return { calls, exitCode, merges, text: out.join("\n"), waits };
}

test("READY: green checks, ordinary paths, base dev", () => {
  const { exitCode, text, merges, calls } = land(["7"]);
  assert.equal(exitCode, EXIT.READY);
  assert.match(text, READY);
  assert.equal(text.split("\n").at(-1), "READY");
  assert.match(text, HEAD_ROW);
  assert.match(text, CHECKS_ROW);
  assert.match(text, RISK_ROW);
  assert.deepEqual(merges, [], "read-only without --merge");
  for (const args of calls)
    assert.ok(
      args.includes(REPO) || args.some((arg) => arg.includes(REPO)),
      `every gh call names the repository: ${args.join(" ")}`
    );
});

test("the report never prints body text beyond the review line", () => {
  const body = `do-not-print-this-body-text\n${line("security-reviewer", HEAD)}\n`;
  const scenario = {
    files: [HIGH_RISK],
    pr: pull({ body, labels: [{ name: "risk:high" }] }),
  };
  const plain = land(["7"], scenario);
  const json = land(["7", "--json"], scenario);
  assert.match(plain.text, READY);
  assert.ok(plain.text.includes(line("security-reviewer", HEAD)));
  assert.doesNotMatch(plain.text, SECRET);
  assert.doesNotMatch(json.text, SECRET);
  assert.equal(JSON.parse(json.text).verdict, "READY");
});

test("WAIT: checks still running, and --merge refuses", () => {
  const scenario = {
    checks: [check("CI Success", "pass"), check("Build Web Apps", "pending")],
  };
  const read = land(["7"], scenario);
  assert.equal(read.exitCode, EXIT.WAIT);
  assert.match(read.text, WAIT_RUNNING);
  const merge = land(["7", "--merge"], scenario);
  assert.equal(merge.exitCode, EXIT.WAIT);
  assert.match(merge.text, REFUSED);
  assert.deepEqual(merge.merges, []);
});

test("WAIT: no checks have reported yet", () => {
  const { exitCode, text } = land(["7"], { checks: null });
  assert.equal(exitCode, EXIT.WAIT);
  assert.match(text, WAIT_NONE);
});

test("BLOCKED: a failing check wins over a pending one", () => {
  const { exitCode, text, merges } = land(["7", "--merge"], {
    checks: [check("CI Success", "fail"), check("Build Web Apps", "pending")],
  });
  assert.equal(exitCode, EXIT.BLOCKED);
  assert.match(text, BLOCKED_FAILING);
  assert.match(text, PENDING_ROW);
  assert.deepEqual(merges, []);
});

test("BLOCKED: a PR whose base is main is refused, also with --merge", () => {
  const { exitCode, text, merges } = land(["7", "--merge"], {
    pr: pull({ baseRefName: "main" }),
  });
  assert.equal(exitCode, EXIT.BLOCKED);
  assert.match(text, BLOCKED_BASE);
  assert.deepEqual(merges, []);
});

test("BLOCKED: the stale line that blocked a staging cut (an older head)", () => {
  const { exitCode, text, merges } = land(["7", "--merge"], {
    files: [HIGH_RISK],
    pr: pull({
      body: `Body.\n\n${line("security-reviewer", OLD)}\n`,
      labels: [{ name: "risk:high" }],
    }),
  });
  assert.equal(exitCode, EXIT.BLOCKED);
  assert.match(text, BLOCKED_STALE);
  assert.match(text, REVIEW_STALE_ROW);
  assert.deepEqual(merges, []);
});

test("BLOCKED: risk:high with no review line, or one hidden in a comment", () => {
  for (const body of [
    "Body.",
    `<!--\n${line("security-reviewer", HEAD)}\n-->`,
  ]) {
    const { exitCode, text } = land(["7"], {
      files: [HIGH_RISK],
      pr: pull({ body, labels: [{ name: "risk:high" }] }),
    });
    assert.equal(exitCode, EXIT.BLOCKED);
    assert.match(text, BLOCKED_NO_LINE);
  }
});

test("BLOCKED: conflicts, draft, missing risk label, unknown files, merge state", () => {
  const cases = [
    [{ pr: pull({ mergeStateStatus: "DIRTY" }) }, BLOCKED_CONFLICT],
    [{ pr: pull({ isDraft: true }) }, BLOCKED_DRAFT],
    [{ pr: pull({ labels: [] }) }, BLOCKED_LABEL],
    [{ files: null }, BLOCKED_FILES],
    [{ pr: pull({ mergeStateStatus: "BLOCKED" }) }, BLOCKED_STATE],
    [{ pr: pull({ mergedAt: MERGED_AT, state: "MERGED" }) }, BLOCKED_MERGED],
  ];
  for (const [scenario, expected] of cases) {
    const { exitCode, text, merges } = land(["7", "--merge"], scenario);
    assert.equal(exitCode, EXIT.BLOCKED, String(expected));
    assert.match(text, expected);
    assert.deepEqual(merges, []);
  }
});

test("WAIT: merge state still UNKNOWN after asking again", () => {
  const { exitCode, text, waits, calls } = land(["7"], {
    pr: pull({ mergeStateStatus: "UNKNOWN" }),
  });
  assert.equal(exitCode, EXIT.WAIT);
  assert.match(text, WAIT_STATE);
  assert.equal(waits.length, 3);
  assert.equal(calls.filter(([, action]) => action === "view").length, 4);
});

test("a missing risk label on high-risk paths still asks for the line", () => {
  const { exitCode, text } = land(["7"], {
    files: [HIGH_RISK],
    pr: pull({ labels: [] }),
  });
  assert.equal(exitCode, EXIT.BLOCKED);
  assert.match(text, REVIEW_PATHS_ROW);
  assert.match(text, BLOCKED_LABEL);
});

test("OWNER-MERGE: an owner-merge path is listed and never merged", () => {
  const { exitCode, text, merges } = land(["7", "--merge"], {
    checks: [check("CI Success", "fail")],
    files: [OWNER_SCRIPT, ORDINARY],
    pr: pull({
      body: line("security-reviewer", HEAD),
      labels: [{ name: "risk:high" }],
    }),
  });
  assert.equal(exitCode, EXIT.OWNER_MERGE);
  assert.match(text, OWNER_MERGE);
  assert.match(text, ALSO_FAILING);
  assert.match(text, REFUSED);
  assert.deepEqual(merges, []);
});

test("agent-rules paths need the review line, then are READY", () => {
  const files = [SKILL];
  const labels = [{ name: "risk:high" }];
  const without = land(["7"], { files, pr: pull({ labels }) });
  assert.equal(without.exitCode, EXIT.BLOCKED);
  assert.match(without.text, BLOCKED_NO_LINE);
  const withLine = land(["7"], {
    files,
    pr: pull({ body: line("security-reviewer", HEAD), labels }),
  });
  assert.equal(withLine.exitCode, EXIT.READY);
  assert.match(withLine.text, AGENT_RULES_ROW);
});

test("--merge on READY merges alone, pinned to the head, and confirms", () => {
  const { exitCode, text, merges, calls } = land(["7", "--merge"]);
  assert.equal(exitCode, EXIT.READY);
  assert.match(text, READY);
  assert.match(text, MERGED);
  assert.deepEqual(merges, [
    [
      "pr",
      "merge",
      "7",
      "--repo",
      REPO,
      "--merge",
      "--match-head-commit",
      HEAD,
    ],
  ]);
  assert.ok(!calls.flat().includes("--auto"), "never arms auto-merge");
  assert.ok(!calls.flat().includes("--admin"));
});

test("--merge reports a failed or unconfirmed merge with its own exit code", () => {
  const failed = land(["7", "--merge"], { mergeFails: true });
  assert.equal(failed.exitCode, EXIT.MERGE_UNCONFIRMED);
  assert.match(failed.text, MERGE_FAILED);
  const ignored = land(["7", "--merge"], { mergeIgnored: true });
  assert.equal(ignored.exitCode, EXIT.MERGE_UNCONFIRMED);
  assert.match(ignored.text, NOT_MERGED);
});

test("another repository can be read but is never READY to merge", () => {
  const { exitCode, text, merges, calls } = land(
    ["7", "--repo", "someone/else", "--merge"],
    {}
  );
  assert.equal(exitCode, EXIT.BLOCKED);
  assert.match(text, BLOCKED_REPO);
  assert.deepEqual(merges, []);
  assert.ok(calls.every((args) => args.join(" ").includes("someone/else")));
});

test("inline comments on the head are counted and their first lines shown", () => {
  const comments = [
    {
      body: "<!-- marker -->\n\n_Potential issue_ | _Major_\n\nLong detail.",
      line: 12,
      original_commit_id: HEAD,
      path: ORDINARY,
      user: { login: "coderabbitai[bot]" },
    },
    {
      body: "Agreed, fixed.",
      in_reply_to_id: 1,
      original_commit_id: HEAD,
      path: ORDINARY,
      user: { login: "Marcus100" },
    },
    {
      body: "old\u001b[31m remark",
      original_commit_id: OLD,
      path: ORDINARY,
      user: { login: "someone" },
    },
  ];
  const summary = summariseComments(comments, HEAD);
  assert.deepEqual(
    {
      earlier: summary.earlier,
      onHead: summary.onHead,
      replies: summary.replies,
    },
    { earlier: 1, onHead: 1, replies: 1 }
  );
  const { text, exitCode } = land(["7"], { comments });
  assert.equal(exitCode, EXIT.READY, "comments are shown, they do not block");
  assert.match(text, COMMENTS_ROW);
  assert.match(text, COMMENT_LINE);
});

test("clean removes control characters and bounds the length", () => {
  assert.equal(clean("a\u001b[31mb‮c\nd"), "a [31mb c d");
  assert.equal(clean("x".repeat(500)).length, 120);
});

test("check buckets fall back to the state when gh gives no bucket", () => {
  const summary = summariseChecks([
    { name: "a", state: "SUCCESS" },
    { name: "b", state: "FAILURE" },
    { name: "c", state: "IN_PROGRESS" },
    { name: "d", state: "SKIPPED" },
    { name: "e", state: "CANCELLED" },
  ]);
  assert.deepEqual(summary.counts, {
    cancel: 1,
    fail: 1,
    pass: 1,
    pending: 1,
    skipping: 1,
  });
  assert.deepEqual(summary.failing, ["b", "e"]);
  assert.deepEqual(summary.pending, ["c"]);
});

test("a cancelled run is failing unless the same check ran again", () => {
  const rerun = summariseChecks([
    check("CI Success", "cancel"),
    check("CI Success", "pass"),
    check("Build Web Apps", "pass"),
  ]);
  assert.deepEqual(rerun.failing, []);
  assert.equal(rerun.counts.cancel, 1);
  const alone = summariseChecks([
    check("CI Success", "cancel"),
    { ...check("CI Success", "pass"), workflow: "Other" },
  ]);
  assert.deepEqual(alone.failing, ["CI Success"]);
  const { exitCode, text } = land(["7"], {
    checks: [check("CI Success", "cancel"), check("Build Web Apps", "pass")],
  });
  assert.equal(exitCode, EXIT.BLOCKED);
  assert.match(text, BLOCKED_FAILING);
});

test("a line that names no head is reported as not valid, with the form", () => {
  const { exitCode, text } = land(["7"], {
    files: [HIGH_RISK],
    pr: pull({
      body: "Security review: pending",
      labels: [{ name: "risk:high" }],
    }),
  });
  assert.equal(exitCode, EXIT.BLOCKED);
  assert.match(text, BLOCKED_INVALID);
});

test("the review line rule stays in step with the staging gate and the hook", () => {
  const bodies = [
    "",
    "Security review",
    line("security-reviewer", HEAD),
    line("security-reviewer", OLD),
    `${line("security-reviewer", OLD)}\n${line("codex", HEAD)}`,
    `Intro\r\n${line("security-reviewer", HEAD)}\r\nMore`,
    `security review:   no open findings (x, ${HEAD})`,
    `Security review: no open findings (security-reviewer, ${HEAD}) and more`,
    `Security review: no open findings (${HEAD})`,
    `> ${line("security-reviewer", HEAD)}`,
  ];
  for (const body of bodies) {
    const state = reviewLineState(body, HEAD);
    assert.equal(state.stagingGate, hasSecurityReview(body, HEAD), body);
    assert.equal(
      state.mergeHook,
      missingReviewLines(body, HEAD).length === 0,
      body
    );
    assert.equal(state.present, state.stagingGate && state.mergeHook, body);
  }
  assert.equal(reviewLineState(bodies[2], HEAD).present, true);
  assert.equal(reviewLineState(bodies[2], HEAD).reviewer, "security-reviewer");
  assert.deepEqual(reviewLineState(bodies[3], HEAD).staleHeads, [OLD]);
  // The staging gate accepts loose spacing; the merge hook does not.
  assert.equal(reviewLineState(bodies[6], HEAD).present, false);
});

/** The regular expressions of one list in the hook's source text. */
function hookPatterns(source, list) {
  const block = list.exec(source)?.[1];
  assert.ok(block, "the hook still declares the list as a const array");
  return block
    .split("\n")
    .map((entry) => PATTERN_LINE.exec(entry))
    .filter(Boolean)
    .map(([, pattern, flags]) => new RegExp(pattern, flags));
}

test("path classes match the hook's OWNER_ONLY_PATHS and SAFETY_PATHS", () => {
  const source = readFileSync(HOOK, "utf8");
  const owner = hookPatterns(source, OWNER_LIST);
  const safety = hookPatterns(source, SAFETY_LIST);
  assert.ok(owner.length >= 20 && safety.length >= 5, "lists were read");
  // One sample per hook pattern. A pattern added to the hook with no sample
  // here fails below, so this list is reviewed whenever the hook's lists move.
  const samples = [
    ".claude/hooks/block-dangerous-git.mjs",
    ".claude/settings.json",
    ".claude/settings.local.json",
    ".codex/config.toml",
    ".agents/rules/settings.json",
    "scripts/agents/land.mjs",
    "scripts/ops/promote-staging.mjs",
    ".devcontainer/devcontainer.json",
    ".vscode/settings.json",
    ".mcp.json",
    ".gitleaks.toml",
    "skills-lock.json",
    "pnpm-workspace.yaml",
    ".npmrc",
    "pnpm-lock.yaml",
    ".github/workflows/ci-api.yml",
    "infra/github/rulesets.json",
    "docs/CODEOWNERS",
    ".husky/pre-commit",
    "package.json",
    "scripts/guardrails/risk-tier.mjs",
    "scripts/verification/receipt.mjs",
    ".claude/skills/land/SKILL.md",
    ".agents/rules/ultracite.mdc",
    "docs/agents/workflow.md",
    "AGENTS.md",
    "scripts/guardrails/skill-lint.test.mjs",
    "apps/api/fastapi/AGENTS.md",
    "apps/web/gms/package.json",
    ORDINARY,
    HIGH_RISK,
  ];
  for (const pattern of [...owner, ...safety])
    assert.ok(
      samples.some((path) => pattern.test(path)),
      `no sample path covers the hook pattern ${pattern}; add one`
    );
  const expected = { owner: [], refused: [], safety: [] };
  for (const path of samples) {
    if (owner.some((pattern) => pattern.test(path))) expected.owner.push(path);
    else if (safety.some((pattern) => pattern.test(path)))
      expected.safety.push(path);
  }
  assert.deepEqual(classifyPaths(samples, HEAD), expected);
  assert.ok(expected.owner.length > 0 && expected.safety.length > 0);
  assert.ok(!expected.owner.includes("apps/api/fastapi/AGENTS.md"));
});

test("evaluate is pure and render ends with the verdict", () => {
  const { gh } = fakeGh();
  const report = evaluate(
    loadPull(7, REPO, gh, () => undefined),
    {
      repo: REPO,
    }
  );
  assert.equal(report.verdictKind, "READY");
  assert.equal(render(report).split("\n").at(-1), report.verdict);
  assert.equal("body" in report, false);
});

test("arguments: number, flags, and errors", () => {
  assert.deepEqual(parseArgs(["12", "--merge", "--json"]), {
    json: true,
    merge: true,
    number: 12,
    repo: REPO,
  });
  assert.equal(parseArgs(["12", "--repo", "a/b"]).repo, "a/b");
  assert.throws(() => parseArgs([]), NEEDS_NUMBER);
  assert.throws(() => parseArgs(["12", "--auto"]), UNEXPECTED);
  assert.throws(() => parseArgs(["12", "13"]), UNEXPECTED);
  assert.throws(() => parseArgs(["0"]), UNEXPECTED);
  assert.throws(() => parseArgs(["12", "--repo", "nope"]), REPO_RULE);
});

test("run as a command: bad arguments exit 2 with the usage line", () => {
  const result = spawnSync("node", [SCRIPT, "--merge"], { encoding: "utf8" });
  assert.equal(result.status, EXIT.USAGE);
  assert.match(result.stderr, USAGE);
});
