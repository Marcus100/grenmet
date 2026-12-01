import assert from "node:assert/strict";
import test from "node:test";
import {
  answer,
  checkCi,
  checkCodeRabbit,
  checkCommits,
  checkFreshReview,
  checkHead,
  checkHighRisk,
  checkOwnerPaths,
  checkRiskTier,
  classifyPath,
  EXIT_FAIL,
  EXIT_OWNER_MERGE,
  makeApi,
  parseArgs,
  render,
  runGate,
  severity,
} from "./review-gate.mjs";

const PENDING = /pending/u;
const RISK_HIGH = /risk:high/u;
const SECURITY_LINE = /Security review/u;
const CODEX = /Codex/u;
const FINDING_11 = /service\.py:10 \(comment 11\)/u;
const FINDING_12 = /comment 12/u;
const QUERY = /\?.*$/u;
const REPO_PREFIX = /^repos\/Marcus100\/grenmet\//u;
const GRAPHQL = /graphql/iu;
const PASS_HEAD = /^PASS {8}head/mu;
const BLOCKED = /^BLOCKED/mu;
const OWNER_MERGE = /^OWNER-MERGE/mu;
const USAGE = /Usage/u;
const FULL_SHA_HINT = /40-character/u;
const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const FIX = "c".repeat(40);
const REQUIRED = new Set(["Biome Check", "CI Success", "Build Web Apps"]);
const HUMAN = { login: "Marcus100", type: "User" };
const RABBIT = { login: "coderabbitai[bot]", type: "Bot" };
const CODEX_APP = { login: "chatgpt-codex-connector[bot]", type: "Bot" };

const icon = (level) =>
  `<!-- coderabbit-ai-generated:v1 -->\n\n**<picture><img src="https://example.test/${level.toLowerCase()}-16.svg" alt=""></picture> ${level}** · **Functional Correctness**\n\n**Handle the empty case.**\n\nBody text that says Major things.`;

const finding = (id, level, extra = {}) => ({
  body: icon(level),
  commit_id: HEAD,
  created_at: "2026-11-30T10:00:00Z",
  id,
  line: 10,
  original_commit_id: OLD,
  original_line: 10,
  path: "apps/api/fastapi/src/example/service.py",
  position: 4,
  user: RABBIT,
  ...extra,
});

const reply = (id, inReplyTo, body, user = HUMAN) => ({
  body,
  created_at: "2026-11-30T11:00:00Z",
  id,
  in_reply_to_id: inReplyTo,
  path: "apps/api/fastapi/src/example/service.py",
  user,
});

const freshReview = (sha = HEAD, verdict = "no blocking findings") => ({
  body: `**Review record: code-reviewer (fresh context), head ${sha}. Verdict: ${verdict}.**`,
  created_at: "2026-11-30T12:00:00Z",
  html_url: "https://github.test/c/1",
  user: HUMAN,
});

const codexComment = (sha = HEAD) => ({
  body: `**Cross-family review: Codex (OpenAI family)**\n\nCross-family review of head \`${sha}\`. No blocking findings.`,
  created_at: "2026-11-30T12:30:00Z",
  html_url: "https://github.test/c/2",
  user: HUMAN,
});

const run = (name, conclusion = "success", id = 1) => ({
  conclusion,
  id,
  name,
  status: "completed",
});

function data(overrides = {}) {
  const base = {
    changedSince: () => new Set(),
    checkRuns: [run("Biome Check"), run("CI Success"), run("Build Web Apps")],
    commits: [
      { commit: { message: "fix(api): handle empty case" }, sha: FIX },
      { commit: { message: "feat(api): example" }, sha: HEAD },
    ],
    files: [{ filename: "apps/api/fastapi/src/example/service.py" }],
    head: HEAD,
    issueComments: [freshReview()],
    number: 7,
    pull: {
      base: { ref: "dev" },
      body: "Fixes #1",
      draft: false,
      head: { sha: HEAD },
      labels: [{ name: "risk:standard" }],
      state: "open",
    },
    reviewComments: [],
    reviews: [],
    statuses: [],
  };
  return { ...base, ...overrides, pull: { ...base.pull, ...overrides.pull } };
}

// 1. Head
test("head passes on an open dev PR and pins to the head sha", () => {
  assert.equal(checkHead(data()).status, "PASS");
  assert.equal(checkHead(data(), HEAD).status, "PASS");
});

test("head fails on a moved head, a draft or a non-dev base", () => {
  assert.equal(checkHead(data(), OLD).status, "FAIL");
  assert.equal(checkHead(data({ pull: { draft: true } })).status, "FAIL");
  assert.equal(checkHead(data({ pull: { state: "closed" } })).status, "FAIL");
  assert.equal(
    checkHead(
      data({ pull: { merged_at: "2026-11-30T12:00:00Z", state: "closed" } })
    ).status,
    "PASS"
  );
  assert.equal(
    checkHead(data({ pull: { base: { ref: "staging" } } })).status,
    "FAIL"
  );
});

// 2. CI
test("ci passes when every required check and both gate jobs are green", () => {
  const outcome = checkCi(data(), REQUIRED);
  assert.equal(outcome.status, "PASS");
});

test("ci fails on a red, pending or missing required check", () => {
  const red = data({
    checkRuns: [run("Biome Check", "failure"), run("CI Success")],
  });
  const outcome = checkCi(red, REQUIRED);
  assert.equal(outcome.status, "FAIL");
  assert.deepEqual(outcome.details, [
    "Biome Check: fail",
    "Build Web Apps: missing",
  ]);
  const pending = data({
    checkRuns: [
      run("Biome Check"),
      run("CI Success"),
      { id: 2, name: "Build Web Apps", status: "in_progress" },
    ],
  });
  assert.match(checkCi(pending, REQUIRED).details[0], PENDING);
});

test("ci reads the latest rerun and falls back to commit statuses", () => {
  const rerun = data({
    checkRuns: [
      run("Biome Check", "failure", 1),
      run("Biome Check", "success", 2),
      run("CI Success"),
    ],
    statuses: [{ context: "Build Web Apps", state: "success" }],
  });
  assert.equal(checkCi(rerun, REQUIRED).status, "PASS");
});

test("ci fails closed when the required list is unknown", () => {
  assert.equal(checkCi(data(), null).status, "FAIL");
});

// 3. Risk tier
test("risk tier passes when the label is at or above the computed tier", () => {
  assert.equal(checkRiskTier(data()).status, "PASS");
  const docs = data({
    files: [{ filename: "docs/example.md" }],
    pull: { labels: [{ name: "risk:standard" }] },
  });
  assert.equal(checkRiskTier(docs).status, "PASS");
});

test("risk tier fails on a missing label or one below the paths", () => {
  assert.equal(checkRiskTier(data({ pull: { labels: [] } })).status, "FAIL");
  const migration = data({
    files: [{ filename: "apps/api/fastapi/alembic/versions/x.py" }],
  });
  const outcome = checkRiskTier(migration);
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.summary, RISK_HIGH);
});

test("risk tier counts the old name of a renamed file", () => {
  const renamed = data({
    files: [
      {
        filename: "docs/moved.yml",
        previous_filename: ".github/workflows/ci.yml",
      },
    ],
  });
  assert.equal(checkRiskTier(renamed).status, "FAIL");
});

// 4. Fresh-context review
test("fresh review passes on a record naming a reviewer and the head", () => {
  assert.equal(checkFreshReview(data()).status, "PASS");
  const headed = data({
    issueComments: [
      {
        ...freshReview(),
        body: `**Fresh-context review of head \`${HEAD}\`** (code-reviewer): no blocking findings.`,
      },
    ],
  });
  assert.equal(checkFreshReview(headed).status, "PASS");
});

test("fresh review fails for an older head, a bot, or no reviewer named", () => {
  assert.equal(
    checkFreshReview(data({ issueComments: [freshReview(OLD)] })).status,
    "FAIL"
  );
  assert.equal(
    checkFreshReview(
      data({ issueComments: [{ ...freshReview(), user: RABBIT }] })
    ).status,
    "FAIL"
  );
  assert.equal(
    checkFreshReview(
      data({
        issueComments: [
          { ...freshReview(), body: `Review record for ${HEAD}: fine.` },
        ],
      })
    ).status,
    "FAIL"
  );
});

test("fresh review fails when the latest record has a blocking verdict", () => {
  const blocking = data({
    issueComments: [freshReview(HEAD, "one major, being fixed")],
  });
  assert.equal(checkFreshReview(blocking).status, "FAIL");
});

// 5. risk:high
const high = (overrides = {}) =>
  data({
    ...overrides,
    pull: {
      body: `Fixes #1\n\nSecurity review: no open findings (security-reviewer, ${HEAD})`,
      labels: [{ name: "risk:high" }],
      ...overrides.pull,
    },
  });

test("high risk is skipped below risk:high", () => {
  assert.equal(checkHighRisk(data()).status, "SKIP");
});

test("high risk passes with the security line and a Codex comment or app review", () => {
  assert.equal(
    checkHighRisk(high({ issueComments: [freshReview(), codexComment()] }))
      .status,
    "PASS"
  );
  const app = high({
    reviews: [{ body: "", commit_id: HEAD, user: CODEX_APP }],
  });
  assert.equal(checkHighRisk(app).status, "PASS");
});

test("high risk fails on a stale security sha or a missing Codex review", () => {
  const stale = high({
    issueComments: [codexComment()],
    pull: {
      body: `Security review: no open findings (security-reviewer, ${OLD})`,
    },
  });
  const outcome = checkHighRisk(stale);
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.details[0], SECURITY_LINE);
  const noCodex = high({ issueComments: [codexComment(OLD)] });
  assert.match(checkHighRisk(noCodex).details[0], CODEX);
});

// 6. CodeRabbit
test("severity reads CodeRabbit's header, not the finding text", () => {
  assert.equal(severity(icon("Major")), "major");
  assert.equal(severity(icon("Critical")), "critical");
  assert.equal(severity(icon("Minor")), "minor");
  assert.equal(severity("**Tidy this.**\n\nNo marker here at all."), "unknown");
});

test("coderabbit passes with no findings and reports minors as INFO", () => {
  assert.equal(checkCodeRabbit(data()).status, "PASS");
  const minor = checkCodeRabbit(
    data({ reviewComments: [finding(1, "Minor"), finding(2, "Trivial")] })
  );
  assert.equal(minor.status, "PASS");
  assert.equal(minor.details.length, 2);
  assert.ok(minor.details.every((line) => line.startsWith("INFO")));
});

test("coderabbit fails on an unanswered Major or Critical with path:line and id", () => {
  const outcome = checkCodeRabbit(
    data({
      reviewComments: [finding(11, "Major"), finding(12, "Critical")],
    })
  );
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.details[0], FINDING_11);
  assert.match(outcome.details[1], FINDING_12);
});

test("a 'Fixed in <sha>' reply answers only when the sha is a PR commit", () => {
  const fixed = data({
    reviewComments: [
      finding(1, "Major"),
      reply(2, 1, `Fixed in ${FIX.slice(0, 9)}.`),
    ],
  });
  assert.equal(checkCodeRabbit(fixed).status, "PASS");
  const unknown = data({
    reviewComments: [
      finding(1, "Major"),
      reply(2, 1, `Fixed in ${"d".repeat(9)}.`),
    ],
  });
  assert.equal(checkCodeRabbit(unknown).status, "FAIL");
});

test("'Not applicable:' and 'Won't fix:' replies need a reason", () => {
  for (const body of [
    "Not applicable: the value is never user supplied.",
    "Won't fix: tracked in #12 for the next release.",
  ]) {
    const answered = data({
      reviewComments: [finding(1, "Major"), reply(2, 1, body)],
    });
    assert.equal(checkCodeRabbit(answered).status, "PASS", body);
  }
  const bare = data({
    reviewComments: [finding(1, "Major"), reply(2, 1, "Not applicable:")],
  });
  assert.equal(checkCodeRabbit(bare).status, "FAIL");
});

test("replies from bots, other threads or before the finding do not count", () => {
  const bot = data({
    reviewComments: [
      finding(1, "Major"),
      reply(2, 1, `Fixed in ${FIX}`, RABBIT),
      reply(3, 99, `Fixed in ${FIX}`),
      { ...reply(4, 1, `Fixed in ${FIX}`), created_at: "2026-11-29T00:00:00Z" },
    ],
  });
  assert.equal(checkCodeRabbit(bot).status, "FAIL");
});

test("an outdated finding counts as answered only when its file changed later", () => {
  const outdated = finding(1, "Major", {
    commit_id: OLD,
    line: null,
    position: null,
  });
  const touched = data({
    changedSince: (sha) => (sha === OLD ? new Set([outdated.path]) : new Set()),
    reviewComments: [outdated],
  });
  assert.equal(answer(outdated, touched), "outdated, file changed since");
  assert.equal(checkCodeRabbit(touched).status, "PASS");
  const untouched = data({ reviewComments: [outdated] });
  assert.equal(checkCodeRabbit(untouched).status, "FAIL");
  const unknown = data({
    changedSince: () => null,
    reviewComments: [outdated],
  });
  assert.equal(checkCodeRabbit(unknown).status, "FAIL");
});

// 7. Commits
test("commits pass without and fail with a co-author trailer", () => {
  assert.equal(checkCommits(data()).status, "PASS");
  const trailer = data({
    commits: [
      {
        commit: { message: "fix: x\n\nCo-Authored-By: Someone <a@b.test>" },
        sha: FIX,
      },
    ],
  });
  assert.equal(checkCommits(trailer).status, "FAIL");
});

// 8. Owner paths, classified by the real safety hook
test("the safety hook classifies enforcement, agent-rules and ordinary paths", () => {
  assert.equal(classifyPath(".github/workflows/ci.yml", HEAD), "owner");
  assert.equal(classifyPath("scripts/agents/review-gate.mjs", HEAD), "owner");
  assert.equal(classifyPath("package.json", HEAD), "owner");
  assert.equal(classifyPath("docs/agents/workflow.md", HEAD), "agent-rules");
  assert.equal(
    classifyPath(".claude/skills/commit/SKILL.md", HEAD),
    "agent-rules"
  );
  assert.equal(classifyPath("AGENTS.md", HEAD), "agent-rules");
  assert.equal(classifyPath("apps/web/gms/src/page.tsx", HEAD), "ordinary");
  assert.equal(classifyPath("apps/web/gms/AGENTS.md", HEAD), "ordinary");
});

test("owner paths pass for ordinary files and stop on owner-merge files", () => {
  assert.equal(checkOwnerPaths(data()).status, "PASS");
  const rules = data({ files: [{ filename: "docs/agents/workflow.md" }] });
  const outcome = checkOwnerPaths(rules);
  assert.equal(outcome.status, "OWNER-MERGE");
  assert.ok(outcome.details.some((line) => line.includes("Codex review")));
  const renamedOut = data({
    files: [
      { filename: "docs/hooks.mjs", previous_filename: ".claude/hooks/x.mjs" },
    ],
  });
  assert.equal(checkOwnerPaths(renamedOut).status, "OWNER-MERGE");
});

test("owner paths fail closed on an unexpected hook message", () => {
  const outcome = checkOwnerPaths(data(), () => "something new");
  assert.equal(outcome.status, "FAIL");
});

// Wiring
function fakeApi(pages, calls = []) {
  return (path, options = {}) => {
    calls.push({ options, path });
    const key = path.replace(QUERY, "").replace(REPO_PREFIX, "");
    if (!(key in pages)) throw new Error(`unexpected ${path}`);
    return pages[key];
  };
}

function pagesFor(overrides = {}) {
  const d = data();
  return {
    "commits/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/check-runs": d.checkRuns,
    "commits/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/status": { statuses: [] },
    "issues/7/comments": d.issueComments,
    "pulls/7": d.pull,
    "pulls/7/comments": [],
    "pulls/7/commits": d.commits,
    "pulls/7/files": d.files,
    "pulls/7/reviews": [],
    ...overrides,
  };
}

test("runGate exits 0 when every check passes and prints the merge command", () => {
  const calls = [];
  const outcome = runGate(7, {
    api: fakeApi(pagesFor(), calls),
    required: REQUIRED,
  });
  assert.equal(outcome.exitCode, 0);
  assert.ok(
    calls.every(({ path }) => path.startsWith("repos/Marcus100/grenmet/"))
  );
  assert.ok(calls.every(({ path }) => !GRAPHQL.test(path)));
  const text = render(7, outcome);
  assert.match(text, PASS_HEAD);
  assert.match(text, new RegExp(`--match-head-commit ${HEAD}$`, "u"));
});

test("runGate exits 1 on any FAIL and 3 on owner-merge", () => {
  const failing = runGate(7, {
    api: fakeApi(pagesFor({ "issues/7/comments": [] })),
    required: REQUIRED,
  });
  assert.equal(failing.exitCode, EXIT_FAIL);
  assert.match(render(7, failing), BLOCKED);
  const owner = runGate(7, {
    api: fakeApi(
      pagesFor({ "pulls/7/files": [{ filename: ".github/workflows/ci.yml" }] })
    ),
    required: REQUIRED,
  });
  assert.equal(owner.exitCode, EXIT_OWNER_MERGE);
  assert.match(render(7, owner), OWNER_MERGE);
});

test("runGate fails when GitHub cannot be read", () => {
  const outcome = runGate(7, { api: fakeApi({}), required: REQUIRED });
  assert.equal(outcome.exitCode, EXIT_FAIL);
  assert.equal(outcome.results[0].status, "FAIL");
});

test("makeApi calls gh api over REST and flattens slurped pages", () => {
  const seen = [];
  const exec = (program, args) => {
    seen.push([program, ...args]);
    return args.includes("--slurp")
      ? JSON.stringify([[{ id: 1 }], [{ id: 2 }]])
      : JSON.stringify({ id: 3 });
  };
  const api = makeApi(exec);
  assert.deepEqual(api("repos/x/y/pulls/1/files", { paginate: true }), [
    { id: 1 },
    { id: 2 },
  ]);
  assert.deepEqual(api("repos/x/y/pulls/1"), { id: 3 });
  assert.deepEqual(seen[0], [
    "gh",
    "api",
    "repos/x/y/pulls/1/files",
    "--paginate",
    "--slurp",
  ]);
  const checkRuns = makeApi(() =>
    JSON.stringify([{ check_runs: [{ id: 1 }], total_count: 1 }])
  );
  assert.deepEqual(checkRuns("x", { paginate: true }), [{ id: 1 }]);
});

test("parseArgs takes a PR number and an optional full sha", () => {
  assert.deepEqual(parseArgs(["12"]), { expectedSha: undefined, number: 12 });
  assert.deepEqual(parseArgs(["12", "--sha", HEAD]), {
    expectedSha: HEAD,
    number: 12,
  });
  assert.throws(() => parseArgs([]), USAGE);
  assert.throws(() => parseArgs(["12", "--sha", "abc"]), FULL_SHA_HINT);
});
