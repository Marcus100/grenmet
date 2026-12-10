import "../lib/pin-repo.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findBlockedPattern } from "../../.claude/hooks/block-dangerous-git.mjs";
import { GRENMET_REPO } from "../lib/repo.mjs";
import {
  answer,
  authorFamily,
  bodyFindings,
  changesRequested,
  checkCi,
  checkCodeRabbit,
  checkCommits,
  checkFreshReview,
  checkHead,
  checkHighRisk,
  checkOwnerPaths,
  checkRiskTier,
  classifyPath,
  cleanVerdict,
  coderabbitSetting,
  coderabbitState,
  EXIT_FAIL,
  EXIT_OWNER_MERGE,
  lastVerdict,
  makeApi,
  parseArgs,
  parseRecord,
  parseReviewBody,
  render,
  reviewerFamily,
  runGate,
  securityReviewerMissing,
  severity,
  stripComments,
  toJson,
  unparsedBodies,
  verdictFor,
} from "./review-gate.mjs";

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");

const PENDING = /pending/u;
const RISK_HIGH = /risk:high/u;
const SECURITY_LINE = /Security review/u;
const FINDING_11 = /service\.py:10 \(comment 11\)/u;
const FINDING_12 = /comment 12/u;
const FINDING_3 = /comment 3\)/u;
const UNREADABLE = /severity unreadable/u;
const QUERY = /\?.*$/u;
const REPO_PREFIX = new RegExp(`^repos/${escapeRegExp(GRENMET_REPO)}/`, "u");
const GRAPHQL = /graphql/iu;
const PASS_HEAD = /^PASS {8}head/mu;
const BLOCKED = /^BLOCKED/mu;
const WAIT = /^WAIT:/mu;
const OWNER_MERGE = /^OWNER-MERGE/mu;
const USAGE = /Usage/u;
const FULL_SHA_HINT = /40-character/u;
const FORK = /fork PR/u;
const MERGED = /already merged/u;
const INCOMPLETE = /incomplete/u;
const UNPARSED = /unparsed CodeRabbit body/u;
const ADVISORY = /advisory/u;
const HAS_FINDINGS = /has findings/u;
const NO_CROSS = /no cross-family review/u;
const ASK_RABBIT = /@coderabbitai review/u;
const NO_ARGV = /no script path/u;
const ANSWER_REVIEW = /CodeRabbit review 88:/u;
const WAIT_A_MINUTE = /wait about a minute/u;

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const FIX = "c".repeat(40);
const OTHER = "d".repeat(40);
const BASE_SHA = "e".repeat(40);
const PATH = "apps/api/fastapi/src/almanac/service.py";
const OUTSIDE_PATH = "packages/ui/src/lib/sentry-privacy.ts";
const REQUIRED = new Set(["Biome Check", "CI Success", "Build Web Apps"]);
const HUMAN = { login: "Marcus100", type: "User" };
const STRANGER = { login: "someone-else", type: "User" };
const RABBIT = { login: "coderabbitai[bot]", type: "Bot" };
const CODEX_APP = { login: "chatgpt-codex-connector[bot]", type: "Bot" };
const GATE = fileURLToPath(new URL("./review-gate.mjs", import.meta.url));

const icon = (level) =>
  `<!-- coderabbit-ai-generated:v1 -->\n\n**<picture><img src="https://example.test/review-comment-icons-v1/${level.toLowerCase()}-16.svg" alt=""></picture> ${level}** · **Functional Correctness**\n\n**Handle the empty case.**\n\nBody text that says Major things.`;

const finding = (id, level, extra = {}) => ({
  author_association: "NONE",
  body: icon(level),
  commit_id: HEAD,
  created_at: "2026-11-30T10:00:00Z",
  id,
  line: 10,
  original_commit_id: OLD,
  original_line: 10,
  path: PATH,
  position: 4,
  user: RABBIT,
  ...extra,
});

const reply = (id, inReplyTo, body, extra = {}) => ({
  author_association: "OWNER",
  body,
  created_at: "2026-11-30T11:00:00Z",
  id,
  in_reply_to_id: inReplyTo,
  path: PATH,
  user: HUMAN,
  ...extra,
});

const comment = (body, extra = {}) => ({
  author_association: "OWNER",
  body,
  created_at: "2026-11-30T12:00:00Z",
  html_url: "https://github.test/c/1",
  user: HUMAN,
  ...extra,
});

const record = (
  heading,
  reviewer,
  sha = HEAD,
  verdict = "no blocking findings"
) =>
  `**${heading}**\n\nReviewer: ${reviewer}\nHead: \`${sha}\`\n\nFindings: none.\n\nVerdict: ${verdict}`;

const fresh = (
  reviewer = "code-reviewer",
  sha = HEAD,
  verdict = "no blocking findings",
  extra = {}
) => comment(record("Fresh-context review", reviewer, sha, verdict), extra);

const cross = (
  reviewer = "Codex",
  sha = HEAD,
  verdict = "no blocking findings",
  extra = {}
) =>
  comment(record(`Cross-family review: ${reviewer}`, reviewer, sha, verdict), {
    created_at: "2026-11-30T12:30:00Z",
    ...extra,
  });

const run = (name, conclusion = "success", id = 1) => ({
  conclusion,
  id,
  name,
  status: "completed",
});

const commitEntry = (sha, message, date = "2026-11-30T09:00:00Z") => ({
  commit: { committer: { date }, message },
  sha,
});

const REPO_REF = { full_name: GRENMET_REPO };
const CODERABBIT_RUN = {
  app: { slug: "coderabbitai" },
  conclusion: "success",
  id: 9,
  name: "CodeRabbit",
  status: "completed",
};

function data(overrides = {}) {
  const commits = overrides.commits ?? [
    commitEntry(HEAD, "feat(api): example"),
    commitEntry(FIX, "fix(api): handle empty case", "2026-11-30T10:30:00Z"),
  ];
  const files = overrides.files ?? [{ filename: PATH }];
  const base = {
    checkRuns: [
      run("Biome Check"),
      run("CI Success"),
      run("Build Web Apps"),
      CODERABBIT_RUN,
    ],
    commitFiles: (sha) => (sha === FIX ? new Set([PATH]) : new Set()),
    head: HEAD,
    issueComments: [fresh()],
    number: 7,
    required: REQUIRED,
    reviewComments: [],
    reviews: [],
    statuses: [],
  };
  const pull = {
    base: { ref: "dev", repo: REPO_REF },
    body: "Fixes #1",
    changed_files: files.length,
    commits: commits.length,
    draft: false,
    head: { repo: REPO_REF, sha: HEAD },
    labels: [{ name: "risk:standard" }],
    merged_at: null,
    state: "open",
  };
  return {
    ...base,
    ...overrides,
    commits,
    files,
    pull: { ...pull, ...overrides.pull },
  };
}

// 1. Head
test("head passes on an open dev PR and pins to the head sha", () => {
  assert.equal(checkHead(data()).status, "PASS");
  assert.equal(checkHead(data(), HEAD).status, "PASS");
});

test("head fails on a moved head, a draft, a closed PR or a non-dev base", () => {
  assert.equal(checkHead(data(), OLD).status, "FAIL");
  assert.equal(checkHead(data({ pull: { draft: true } })).status, "FAIL");
  assert.equal(checkHead(data({ pull: { state: "closed" } })).status, "FAIL");
  const staging = data({ pull: { base: { ref: "staging", repo: REPO_REF } } });
  assert.equal(checkHead(staging).status, "FAIL");
});

test("head fails on an already merged PR", () => {
  const merged = checkHead(
    data({ pull: { merged_at: "2026-11-30T12:00:00Z", state: "closed" } })
  );
  assert.equal(merged.status, "FAIL");
  assert.match(merged.details.join(" "), MERGED);
});

test("head fails on a fork PR", () => {
  const fork = checkHead(
    data({
      pull: { head: { repo: { full_name: "stranger/grenmet" }, sha: HEAD } },
    })
  );
  assert.equal(fork.status, "FAIL");
  assert.match(fork.details.join(" "), FORK);
});

test("head fails when the file or commit list is shorter than GitHub's count", () => {
  assert.match(
    checkHead(data({ pull: { changed_files: 5 } })).details.join(" "),
    INCOMPLETE
  );
  assert.match(
    checkHead(data({ pull: { commits: 300 } })).details.join(" "),
    INCOMPLETE
  );
});

// 2. CI
test("ci passes when every required check and both gate jobs are green", () => {
  assert.equal(checkCi(data(), REQUIRED).status, "PASS");
});

test("ci fails on a red or never-reported required check", () => {
  const red = data({
    checkRuns: [run("Biome Check", "failure"), run("CI Success")],
  });
  const outcome = checkCi(red, REQUIRED);
  assert.equal(outcome.status, "FAIL");
  assert.deepEqual(outcome.details, [
    "Biome Check: fail",
    "Build Web Apps: missing",
  ]);
});

test("ci says WAIT, not FAIL, while required checks are still running", () => {
  const pending = data({
    checkRuns: [
      run("Biome Check"),
      { id: 2, name: "Build Web Apps", status: "in_progress" },
    ],
  });
  const outcome = checkCi(pending, REQUIRED);
  assert.equal(outcome.status, "WAIT");
  assert.match(outcome.details[0], PENDING);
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
  const docs = data({ files: [{ filename: "docs/example.md" }] });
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
test("records need a heading, a known reviewer, a Head line and a Verdict line", () => {
  assert.deepEqual(
    parseRecord(record("Fresh-context review", "code-reviewer")),
    {
      head: HEAD,
      kind: "fresh",
      reviewer: "code-reviewer",
      verdict: "no blocking findings",
    }
  );
  assert.equal(parseRecord("Thanks, merged after the review."), null);
  const prose = parseRecord("Review record for a PR: no reviewer was used.");
  assert.equal(prose.reviewer, null);
  assert.equal(prose.head, null);
  const noReviewer = parseRecord(
    `**Review record**\nno reviewer ran\nHead: ${HEAD}\nVerdict: clean`
  );
  assert.equal(noReviewer.reviewer, null);
  assert.equal(parseRecord(record("Review record", "someone")).reviewer, null);
});

test("the last line-anchored Verdict wins; a clean verdict is required", () => {
  assert.equal(
    lastVerdict(
      "Verdict: blocking findings\n...\n**Verdict: no blocking findings**"
    ),
    "no blocking findings"
  );
  assert.equal(lastVerdict("The verdict was fine. no Verdict: here"), null);
  for (const verdict of [
    "no blocking findings",
    "no open findings",
    "clean",
    "approve",
    "pass",
    "LGTM",
  ])
    assert.ok(cleanVerdict(verdict), verdict);
  assert.ok(cleanVerdict(`no blocking findings (head ${HEAD})`, HEAD));
  assert.ok(cleanVerdict(`clean (${HEAD})`, HEAD));
  assert.ok(!cleanVerdict(`clean (head ${OLD})`, HEAD));
  assert.ok(!cleanVerdict(`clean (head ${HEAD})`));
  assert.ok(!cleanVerdict("no blocking findings (see the notes above)"));
  assert.ok(!cleanVerdict("no blocking findings (head abc1234)"));
  assert.equal(
    lastVerdict(
      "Verdict: blocking findings\n<!--\nVerdict: no blocking findings\n-->"
    ),
    "blocking findings"
  );
  for (const verdict of [
    "blocking findings",
    "one major, being fixed",
    "no blocking findings, but one major remains",
    "clean except the migration",
    "pass with caveats",
    null,
  ])
    assert.ok(!cleanVerdict(verdict), String(verdict));
});

test("fresh review passes on a member's clean record for the head", () => {
  assert.equal(checkFreshReview(data()).status, "PASS");
  const reviewBody = data({
    issueComments: [],
    reviews: [{ ...fresh(), submitted_at: "2026-11-30T12:00:00Z" }],
  });
  assert.equal(checkFreshReview(reviewBody).status, "PASS");
});

test("fresh review fails for an older head, a bot, a non-member or no Verdict line", () => {
  for (const issueComments of [
    [fresh("code-reviewer", OLD)],
    [fresh("code-reviewer", HEAD, undefined, { user: RABBIT })],
    [
      fresh("code-reviewer", HEAD, undefined, {
        author_association: "CONTRIBUTOR",
        user: STRANGER,
      }),
    ],
    [
      comment(
        `**Fresh-context review**\nReviewer: code-reviewer\nHead: ${HEAD}`
      ),
    ],
  ])
    assert.equal(checkFreshReview(data({ issueComments })).status, "FAIL");
});

test("fresh review fails when a reviewer's latest record is blocking", () => {
  const blocking = data({
    issueComments: [
      fresh(),
      fresh("code-reviewer", HEAD, "one major, being fixed", {
        created_at: "2026-11-30T13:00:00Z",
      }),
    ],
  });
  assert.equal(checkFreshReview(blocking).status, "FAIL");
});

test("one reviewer's later record cannot override another's blocking verdict", () => {
  const mixed = data({
    issueComments: [
      fresh("code-reviewer", HEAD, "blocking findings"),
      fresh("security-reviewer", HEAD, "no open findings", {
        created_at: "2026-11-30T13:00:00Z",
      }),
      cross("Codex", HEAD, "no blocking findings", {
        created_at: "2026-11-30T14:00:00Z",
      }),
    ],
  });
  assert.equal(checkFreshReview(mixed).status, "FAIL");
});

// 5. risk:high
const SECURITY_BODY = `Fixes #1\nAuthor: claude\n\nSecurity review: no open findings (security-reviewer, ${HEAD})`;
const high = (overrides = {}) =>
  data({
    ...overrides,
    pull: {
      body: SECURITY_BODY,
      labels: [{ name: "risk:high" }],
      ...overrides.pull,
    },
  });
const appReview = (state, body = "") => ({
  body,
  commit_id: HEAD,
  state,
  submitted_at: "2026-11-30T12:00:00Z",
  user: CODEX_APP,
});

test("high risk is skipped below risk:high", () => {
  assert.equal(checkHighRisk(data()).status, "SKIP");
});

test("high risk passes with the security line and a clean cross-family record", () => {
  assert.equal(
    checkHighRisk(high({ issueComments: [fresh(), cross()] })).status,
    "PASS"
  );
  const claudeReviewsCodex = high({
    issueComments: [fresh(), cross("code-reviewer")],
    pull: { body: SECURITY_BODY.replace("Author: claude", "Author: codex") },
  });
  assert.equal(checkHighRisk(claudeReviewsCodex).status, "PASS");
  const app = high({ reviews: [appReview("APPROVED")] });
  assert.equal(checkHighRisk(app).status, "PASS");
});

test("high risk fails on a stale security sha", () => {
  const stale = high({
    issueComments: [cross()],
    pull: {
      body: `Security review: no open findings (security-reviewer, ${OLD})`,
    },
  });
  const outcome = checkHighRisk(stale);
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.details[0], SECURITY_LINE);
});

test("high risk: a missing or old cross-family record is advisory and never fails", () => {
  const noCross = checkHighRisk(high({ issueComments: [cross("Codex", OLD)] }));
  assert.equal(noCross.status, "PASS");
  assert.match(noCross.details.join(" "), ADVISORY);
  const none = checkHighRisk(high({}));
  assert.equal(none.status, "PASS");
});

test("high risk: a blocking cross-family verdict is reported but never gates", () => {
  const blocking = checkHighRisk(
    high({ issueComments: [cross("Codex", HEAD, "blocking findings")] })
  );
  assert.equal(blocking.status, "PASS");
  assert.match(blocking.details.join(" "), HAS_FINDINGS);
  const changesRequested = checkHighRisk(
    high({
      reviews: [
        appReview("CHANGES_REQUESTED", "Verdict: no blocking findings"),
      ],
    })
  );
  assert.equal(changesRequested.status, "PASS");
  assert.match(changesRequested.details.join(" "), HAS_FINDINGS);
});

// 6. CodeRabbit
test("severity reads CodeRabbit's header in both formats, not the finding text", () => {
  assert.equal(severity(icon("Major")), "major");
  assert.equal(severity(icon("Critical")), "critical");
  assert.equal(severity(icon("Minor")), "minor");
  assert.equal(
    severity("_⚠️ Potential issue_ | _🟠 Major_\n\n**Fix it.**\n\nDetails."),
    "major"
  );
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
    data({ reviewComments: [finding(11, "Major"), finding(12, "Critical")] })
  );
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.details[0], FINDING_11);
  assert.match(outcome.details[1], FINDING_12);
});

test("coderabbit fails on a finding whose severity cannot be read", () => {
  const unknown = finding(1, "Major", {
    body: '**<picture><img src="https://example.test/review-comment-icons-v1/purple-16.svg" alt=""></picture> Blocker** · **Style**\n\n**Tidy this.**',
  });
  const outcome = checkCodeRabbit(data({ reviewComments: [unknown] }));
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.details[0], UNREADABLE);
  // A CodeRabbit comment with no finding label is a note, not a failure.
  const note = finding(2, "Major", { body: "**Tidy this.**\n\nNo marker." });
  const noted = checkCodeRabbit(data({ reviewComments: [note] }));
  assert.equal(noted.status, "PASS");
  assert.ok(noted.details[0].startsWith("INFO note"));
});

test("a CodeRabbit finding posted as a reply in a thread still counts", () => {
  const thread = data({
    reviewComments: [
      finding(1, "Minor"),
      reply(2, 1, "Not applicable: the value is never user supplied."),
      finding(3, "Major", {
        created_at: "2026-11-30T11:30:00Z",
        in_reply_to_id: 1,
      }),
      finding(4, "Minor", { body: "Thanks, noted.", in_reply_to_id: 1 }),
    ],
  });
  const outcome = checkCodeRabbit(thread);
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.details[0], FINDING_3);
});

test("'Fixed in <sha>' needs a PR commit after the finding that touched its file", () => {
  const ok = data({
    issueComments: [
      fresh(),
      comment(`CodeRabbit 1: Fixed in ${FIX.slice(0, 9)}`),
    ],
    reviewComments: [finding(1, "Major")],
  });
  assert.equal(checkCodeRabbit(ok).status, "PASS");
  const inThread = data({
    reviewComments: [finding(1, "Major"), reply(2, 1, `Fixed in ${FIX}`)],
  });
  assert.equal(checkCodeRabbit(inThread).status, "PASS");
  // OTHER is not a PR commit; HEAD predates the finding and did not touch it.
  for (const sha of [OTHER, HEAD]) {
    const weak = data({
      reviewComments: [finding(1, "Major"), reply(2, 1, `Fixed in ${sha}`)],
    });
    assert.equal(checkCodeRabbit(weak).status, "FAIL", sha);
  }
  const otherFile = data({
    commitFiles: () => new Set(["docs/other.md"]),
    reviewComments: [finding(1, "Major"), reply(2, 1, `Fixed in ${FIX}`)],
  });
  assert.equal(checkCodeRabbit(otherFile).status, "FAIL");
});

test("a negative fix report is not a fix", () => {
  for (const body of [
    `Not fixed in ${FIX}; still reproduces.`,
    `Was this fixed in ${FIX}? No.`,
  ]) {
    const negative = data({
      reviewComments: [finding(1, "Major"), reply(2, 1, body)],
    });
    assert.equal(checkCodeRabbit(negative).status, "FAIL", body);
  }
  const line = data({
    issueComments: [comment(`CodeRabbit 1: Not fixed in ${FIX}; still open.`)],
    reviewComments: [finding(1, "Major")],
  });
  assert.equal(checkCodeRabbit(line).status, "FAIL");
});

test("'Not applicable:' and 'Won't fix:' answers need a reason", () => {
  for (const text of [
    "Not applicable: the value is never user supplied.",
    "Won't fix: tracked in #12 for the next release.",
  ]) {
    const answered = data({
      issueComments: [fresh(), comment(`Answers:\n\nCodeRabbit 1: ${text}`)],
      reviewComments: [finding(1, "Major")],
    });
    assert.equal(checkCodeRabbit(answered).status, "PASS", text);
  }
  const bare = data({
    reviewComments: [finding(1, "Major"), reply(2, 1, "Not applicable:")],
  });
  assert.equal(checkCodeRabbit(bare).status, "FAIL");
});

test("answers from bots, non-members, other ids or before the finding do not count", () => {
  const ignored = data({
    issueComments: [
      comment("CodeRabbit 1: Won't fix: by a stranger.", {
        author_association: "NONE",
        user: STRANGER,
      }),
      comment("CodeRabbit 99: Won't fix: another finding."),
      comment("CodeRabbit 1: Won't fix: too early.", {
        created_at: "2026-11-29T00:00:00Z",
      }),
    ],
    reviewComments: [
      finding(1, "Major"),
      reply(2, 1, "Won't fix: said the bot.", { user: RABBIT }),
      reply(3, 99, "Won't fix: wrong thread."),
    ],
  });
  assert.equal(checkCodeRabbit(ignored).status, "FAIL");
});

test("an outdated finding is not answered by being outdated", () => {
  const outdated = finding(1, "Major", { line: null, position: null });
  assert.equal(answer(outdated, data(), ["1"]), null);
});

const OUTSIDE_DIFF = `> **⚠️ Outside diff range comments (1)**
>
> <details>
> <summary><strong><picture><img src="https://example.test/major-16.svg" alt=""></picture> Major</strong> · Narrow the rule lookup. · <code>sentry-privacy.ts:96-105</code></summary><blockquote>
>
> \`${OUTSIDE_PATH}:96-105\`
> **<picture><img src="https://example.test/major-16.svg" alt=""></picture> Major** · **Functional Correctness**`;

test("Major findings in CodeRabbit review bodies are read and must be answered", () => {
  const reviews = [
    {
      body: OUTSIDE_DIFF,
      id: 55,
      submitted_at: "2026-11-30T10:00:00Z",
      user: RABBIT,
    },
  ];
  assert.deepEqual(
    bodyFindings(reviews).map((entry) => [entry.key, entry.level]),
    [[`${OUTSIDE_PATH}:96-105`, "major"]]
  );
  assert.equal(checkCodeRabbit(data({ reviews })).status, "FAIL");
  const minorFirst = [
    {
      body: OUTSIDE_DIFF.replaceAll("Major", "Minor"),
      id: 54,
      submitted_at: "2026-11-30T09:00:00Z",
      user: RABBIT,
    },
    ...reviews,
  ];
  assert.equal(bodyFindings(minorFirst)[0].level, "major");
  assert.equal(checkCodeRabbit(data({ reviews: minorFirst })).status, "FAIL");
  const answered = data({
    commitFiles: (sha) => (sha === FIX ? new Set([OUTSIDE_PATH]) : new Set()),
    issueComments: [
      fresh(),
      comment(`CodeRabbit ${OUTSIDE_PATH}:96-105: Fixed in ${FIX}`),
    ],
    reviews,
  });
  assert.equal(checkCodeRabbit(answered).status, "PASS");
});

test("the safety hook lets agents post answers as PR comments but not thread replies", () => {
  assert.equal(
    findBlockedPattern(
      `gh api repos/${GRENMET_REPO}/issues/7/comments -F body=@answers.md`
    ),
    undefined
  );
  assert.notEqual(
    findBlockedPattern(
      `gh api -X POST repos/${GRENMET_REPO}/pulls/7/comments/11/replies -F body=@reply.md`
    ),
    undefined
  );
});

// 7. Commits
test("commits pass without and fail with a co-author trailer", () => {
  assert.equal(checkCommits(data()).status, "PASS");
  const trailer = data({
    commits: [commitEntry(FIX, "fix: x\n\nCo-Authored-By: Someone <a@b.test>")],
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
  const enforcement = data({ files: [{ filename: "package.json" }] });
  assert.equal(checkOwnerPaths(enforcement).status, "OWNER-MERGE");
  const renamedOut = data({
    files: [
      { filename: "docs/hooks.mjs", previous_filename: ".claude/hooks/x.mjs" },
    ],
  });
  assert.equal(checkOwnerPaths(renamedOut).status, "OWNER-MERGE");
});

test("agent-rules paths pass with the Security review line for the head, else fail", () => {
  const files = [{ filename: "docs/agents/workflow.md" }];
  const line = `Security review: no open findings (security-reviewer, ${HEAD})`;
  const ok = checkOwnerPaths(data({ files, pull: { body: line } }));
  assert.equal(ok.status, "PASS");
  assert.ok(ok.details.some((entry) => entry.startsWith("agent-rules:")));
  const stale = checkOwnerPaths(
    data({
      files,
      pull: {
        body: `Security review: no open findings (security-reviewer, ${OLD})`,
      },
    })
  );
  assert.equal(stale.status, "FAIL");
  assert.ok(stale.details.some((entry) => entry.includes("Security review")));
  // Enforcement wins even when the line is present.
  const mixed = checkOwnerPaths(
    data({
      files: [...files, { filename: "package.json" }],
      pull: { body: line },
    })
  );
  assert.equal(mixed.status, "OWNER-MERGE");
});

test("owner paths fail closed on an unexpected hook message", () => {
  assert.equal(checkOwnerPaths(data(), () => "something new").status, "FAIL");
});

// Wiring
const RULESETS = [
  {
    name: "Protect dev",
    rules: [
      {
        parameters: {
          required_status_checks: [...REQUIRED].map((context) => ({
            context,
          })),
        },
        type: "required_status_checks",
      },
    ],
  },
];

function pagesFor(overrides = {}) {
  const d = data();
  return {
    [`commits/${HEAD}/check-runs`]: d.checkRuns,
    [`commits/${HEAD}/status`]: { statuses: [] },
    [`commits/${FIX}`]: { files: [{ filename: PATH }] },
    "branches/dev": { commit: { sha: BASE_SHA } },
    "contents/infra/github/rulesets.json": {
      content: Buffer.from(JSON.stringify(RULESETS)).toString("base64"),
    },
    "issues/7/comments": d.issueComments,
    "pulls/7": d.pull,
    "pulls/7/comments": [],
    "pulls/7/commits": d.commits,
    "pulls/7/files": d.files,
    "pulls/7/reviews": [],
    ...overrides,
  };
}

function fakeApi(pages, calls = []) {
  return (path, options = {}) => {
    calls.push({ options, path });
    const key = path.replace(QUERY, "").replace(REPO_PREFIX, "");
    if (!(key in pages)) throw new Error(`unexpected ${path}`);
    return pages[key];
  };
}

test("runGate exits 0 when every check passes and prints the merge command", () => {
  const calls = [];
  const outcome = runGate(7, { api: fakeApi(pagesFor(), calls) });
  assert.equal(outcome.exitCode, 0, render(7, outcome));
  assert.ok(
    calls.every(({ path }) => path.startsWith(`repos/${GRENMET_REPO}/`))
  );
  assert.ok(calls.every(({ path }) => !GRAPHQL.test(path)));
  assert.ok(calls.some(({ path }) => path.endsWith("branches/dev")));
  assert.ok(
    calls.some(({ path }) => path.endsWith(`rulesets.json?ref=${BASE_SHA}`))
  );
  assert.ok(
    calls.some(({ path }) => path.endsWith(`review-gate.json?ref=${BASE_SHA}`))
  );
  const text = render(7, outcome);
  assert.match(text, PASS_HEAD);
  assert.ok(text.endsWith(`--match-head-commit ${HEAD}`));
});

test("runGate exits 1 on FAIL, 1 with a WAIT line on pending CI, and 3 on owner-merge", () => {
  const failing = runGate(7, {
    api: fakeApi(pagesFor({ "issues/7/comments": [] })),
  });
  assert.equal(failing.exitCode, EXIT_FAIL);
  assert.match(render(7, failing), BLOCKED);
  const waiting = runGate(7, {
    api: fakeApi(
      pagesFor({
        [`commits/${HEAD}/check-runs`]: [
          run("Biome Check"),
          run("CI Success"),
          { id: 3, name: "Build Web Apps", status: "queued" },
          CODERABBIT_RUN,
        ],
      })
    ),
  });
  assert.equal(waiting.exitCode, EXIT_FAIL);
  assert.match(render(7, waiting), WAIT);
  const owner = runGate(7, {
    api: fakeApi(
      pagesFor({ "pulls/7/files": [{ filename: ".github/workflows/ci.yml" }] })
    ),
  });
  assert.equal(owner.exitCode, EXIT_OWNER_MERGE);
  assert.match(render(7, owner), OWNER_MERGE);
});

test("FAIL and OWNER-MERGE together exit 3 and still print the FAIL", () => {
  const both = runGate(7, {
    api: fakeApi(
      pagesFor({
        "issues/7/comments": [],
        "pulls/7/files": [{ filename: ".github/workflows/ci.yml" }],
      })
    ),
  });
  assert.equal(both.exitCode, EXIT_OWNER_MERGE);
  assert.ok(both.results.some((entry) => entry.status === "FAIL"));
});

test("the structured result carries the verdict and matches the exit code", () => {
  const owner = runGate(7, {
    api: fakeApi(
      pagesFor({ "pulls/7/files": [{ filename: ".github/workflows/ci.yml" }] })
    ),
  });
  assert.equal(owner.verdict, "owner-merge");
  const parsed = JSON.parse(toJson(7, owner));
  assert.equal(parsed.verdict, "owner-merge");
  assert.equal(parsed.exitCode, EXIT_OWNER_MERGE);
  assert.equal(parsed.number, 7);
  assert.equal(verdictFor([{ status: "WAIT" }]), "wait");
  assert.equal(verdictFor([{ status: "WAIT" }, { status: "FAIL" }]), "blocked");
  assert.equal(
    verdictFor([{ status: "PASS" }, { status: "SKIP" }]),
    "merge-ok"
  );
});

test("CodeRabbit advisory: an unanswered Critical finding is INFO, not a failure", () => {
  const critical = finding(21, "Critical");
  const required = checkCodeRabbit(
    data({ config: { coderabbit: "required" }, reviewComments: [critical] })
  );
  const advisory = checkCodeRabbit(
    data({ config: { coderabbit: "advisory" }, reviewComments: [critical] })
  );
  assert.equal(required.status, "FAIL");
  assert.equal(advisory.status, "PASS");
  assert.ok(advisory.details.some((line) => line.startsWith("INFO")));
});

test("CodeRabbit advisory reports a finding but never gates; required still does", () => {
  assert.equal(coderabbitSetting("advisory"), "advisory");
  assert.equal(coderabbitSetting("nonsense"), "required");
  assert.equal(coderabbitSetting(undefined), "required");
  const advisory = checkCodeRabbit(
    data({ checkRuns: [], config: { coderabbit: "advisory" } })
  );
  assert.equal(advisory.status, "PASS");
  const required = checkCodeRabbit(
    data({ checkRuns: [], config: { coderabbit: "required" } })
  );
  assert.notEqual(required.status, "PASS");
});

test("runGate fails when GitHub or the rulesets cannot be read", () => {
  const outcome = runGate(7, { api: fakeApi({}) });
  assert.equal(outcome.exitCode, EXIT_FAIL);
  assert.equal(outcome.results[0].status, "FAIL");
  const { "contents/infra/github/rulesets.json": _rulesets, ...pages } =
    pagesFor();
  assert.equal(runGate(7, { api: fakeApi(pages) }).exitCode, EXIT_FAIL);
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
  assert.deepEqual(parseArgs(["12"]), {
    expectedSha: undefined,
    json: false,
    number: 12,
  });
  assert.deepEqual(parseArgs(["12", "--sha", HEAD, "--json"]), {
    expectedSha: HEAD,
    json: true,
    number: 12,
  });
  assert.throws(() => parseArgs(["12", "--bogus"]), USAGE);
  assert.throws(() => parseArgs([]), USAGE);
  assert.throws(() => parseArgs(["12", "--sha", "abc"]), FULL_SHA_HINT);
});

const FAKE_GH = (fixtures) => `#!/usr/bin/env node
const pages = JSON.parse(require("node:fs").readFileSync(${JSON.stringify(fixtures)}, "utf8"));
const [, path, ...flags] = process.argv.slice(2);
const key = path.split("?")[0].replace(${JSON.stringify(`repos/${GRENMET_REPO}/`)}, "");
if (!(key in pages)) { process.stderr.write("no fixture " + key); process.exit(1); }
const data = pages[key];
process.stdout.write(JSON.stringify(flags.includes("--slurp") ? [data] : data));
`;

test("the CLI run through a symlink prints the report and exits non-zero", () => {
  const dir = mkdtempSync(join(tmpdir(), "review-gate-"));
  try {
    const fixtures = join(dir, "fixtures.json");
    writeFileSync(
      fixtures,
      JSON.stringify(pagesFor({ "issues/7/comments": [] }))
    );
    // A fake `gh` on PATH answers from the fixtures; nothing touches the network.
    const gh = join(dir, "gh");
    writeFileSync(gh, FAKE_GH(fixtures));
    chmodSync(gh, 0o755);
    const link = join(dir, "review-gate");
    symlinkSync(GATE, link);
    const cli = spawnSync(process.execPath, [link, "7"], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    });
    assert.ok(cli.stdout.includes("review-gate PR #7"), cli.stderr);
    assert.match(cli.stdout, BLOCKED);
    assert.equal(cli.status, EXIT_FAIL);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

// Rounds 3 and 4 of review: families, CodeRabbit evidence, body formats.
test("the author family comes from the PR body or a codex/ branch", () => {
  assert.equal(authorFamily({ body: "Author: Claude" }), "claude");
  assert.equal(authorFamily({ body: "**Author:** codex" }), "codex");
  assert.equal(
    authorFamily({ body: "Fixes #1", head: { ref: "codex/fix-x" } }),
    "codex"
  );
  assert.equal(
    authorFamily({ body: "<!-- Author: codex -->", head: { ref: "fix/x" } }),
    null
  );
});

test("an author line with text after the family is not a declaration", () => {
  const head = { ref: "fix/x" };
  assert.equal(authorFamily({ body: "Author: codex (default)", head }), null);
  assert.equal(authorFamily({ body: "Author: claude, codex", head }), null);
  assert.equal(authorFamily({ body: "Author: codex.", head }), "codex");
});

test("high risk is advisory without an author family and ignores same-family records", () => {
  const unknown = high({
    issueComments: [cross()],
    pull: {
      body: `Security review: no open findings (security-reviewer, ${HEAD})`,
    },
  });
  assert.equal(checkHighRisk(unknown).status, "PASS");
  const sameFamily = high({ issueComments: [cross("code-reviewer")] });
  assert.equal(checkHighRisk(sameFamily).status, "PASS");
  assert.match(checkHighRisk(sameFamily).details.join(" "), NO_CROSS);
  const codexAuthorCodexReview = high({
    issueComments: [cross("Codex")],
    pull: { body: SECURITY_BODY.replace("Author: claude", "Author: codex") },
  });
  assert.equal(checkHighRisk(codexAuthorCodexReview).status, "PASS");
});

test("coderabbit waits until CodeRabbit has reviewed the head", () => {
  const none = data({ checkRuns: [] });
  assert.equal(coderabbitState(none).state, "none");
  assert.equal(checkCodeRabbit(none).status, "WAIT");
  const running = data({
    checkRuns: [{ ...CODERABBIT_RUN, conclusion: null, status: "in_progress" }],
  });
  assert.equal(checkCodeRabbit(running).status, "WAIT");
  const reviewOnHead = data({
    checkRuns: [],
    reviews: [
      {
        body: "",
        commit_id: HEAD,
        submitted_at: "2026-11-30T10:00:00Z",
        user: RABBIT,
      },
    ],
  });
  assert.equal(checkCodeRabbit(reviewOnHead).status, "PASS");
  const spoofed = data({
    checkRuns: [{ ...CODERABBIT_RUN, app: { slug: "someone-else" } }],
  });
  assert.equal(checkCodeRabbit(spoofed).status, "WAIT");
  const failed = data({
    checkRuns: [{ ...CODERABBIT_RUN, conclusion: "failure" }],
  });
  assert.equal(checkCodeRabbit(failed).status, "FAIL");
});

test("CodeRabbit off in the base branch config is an explicit SKIP, its findings are not read", () => {
  const off = data({ checkRuns: [], config: { coderabbit: "off" } });
  assert.equal(checkCodeRabbit(off).status, "SKIP");
  const offWithMajor = data({
    checkRuns: [],
    config: { coderabbit: "off" },
    reviewComments: [finding(1, "Major"), finding(2, "Critical")],
  });
  assert.equal(checkCodeRabbit(offWithMajor).status, "SKIP");
  const requiredWithMajor = data({
    checkRuns: [],
    config: { coderabbit: "required" },
    reviewComments: [finding(1, "Major")],
  });
  assert.equal(checkCodeRabbit(requiredWithMajor).status, "FAIL");
});

const ADDITIONAL = `<summary><picture><img src="https://example.test/message.svg" alt=""></picture> Additional comments: 1</summary><blockquote>
<summary>apps/api/x.py-512-512: 1</summary><blockquote>

\`512-512\`: **<picture><img src="https://example.test/major-16.svg" alt=""></picture> Major** · **Stability**

<picture><img src="https://example.test/warn.svg" alt=""></picture> **Unverified finding**

**Bound the claim lock wait.**`;
const ARCHITECTURE =
  "**Architecture findings (2)**\n\n- **Major** \u2014 The worker shares a client.\n- **Minor** \u2014 The parser drops spans.";

test("additional-comment and architecture findings in review bodies are parsed", () => {
  const parsed = parseReviewBody({
    body: `${ADDITIONAL}\n\n${ARCHITECTURE}`,
    id: 77,
    submitted_at: "2026-11-30T10:00:00Z",
  });
  assert.deepEqual(
    parsed.map((entry) => [entry.key, entry.level, entry.title]),
    [
      ["apps/api/x.py:512-512", "major", "Bound the claim lock wait."],
      ["architecture:77:1", "major", "The worker shares a client."],
      ["architecture:77:2", "minor", "The parser drops spans."],
    ]
  );
  const reviews = [
    {
      body: ARCHITECTURE,
      id: 77,
      submitted_at: "2026-11-30T10:00:00Z",
      user: RABBIT,
    },
  ];
  assert.equal(checkCodeRabbit(data({ reviews })).status, "FAIL");
  const answered = data({
    issueComments: [
      fresh(),
      comment(
        "CodeRabbit architecture:77:1: Won't fix: one tenant per worker today."
      ),
    ],
    reviews,
  });
  assert.equal(checkCodeRabbit(answered).status, "PASS");
});

test("a CodeRabbit body with findings the parser cannot read fails", () => {
  for (const body of [
    "> **⚠️ Outside diff range comments (1)**\n> something in a new format",
    'A new layout <img src="https://example.test/critical-16.svg"> Critical thing',
  ]) {
    const reviews = [
      { body, id: 88, submitted_at: "2026-11-30T10:00:00Z", user: RABBIT },
    ];
    assert.deepEqual(
      unparsedBodies(reviews).map((entry) => entry.review.id),
      [88]
    );
    const outcome = checkCodeRabbit(data({ reviews }));
    assert.equal(outcome.status, "FAIL");
    assert.match(outcome.details[0], UNPARSED);
  }
});

test("severity is read from the label line only", () => {
  assert.equal(
    severity("**Tidy this.**\n_🟠 Major_ in the second line"),
    "unknown"
  );
});

test("a member's GitHub review that requests changes blocks until a later decision", () => {
  const review = (state, at) => ({
    author_association: "MEMBER",
    body: "",
    commit_id: OLD,
    state,
    submitted_at: at,
    user: { login: "teammate", type: "User" },
  });
  const requested = data({
    reviews: [review("CHANGES_REQUESTED", "2026-11-30T10:00:00Z")],
  });
  assert.deepEqual(changesRequested(requested), ["teammate"]);
  assert.equal(checkFreshReview(requested).status, "FAIL");
  const commentedLater = data({
    reviews: [
      review("CHANGES_REQUESTED", "2026-11-30T10:00:00Z"),
      review("COMMENTED", "2026-11-30T11:00:00Z"),
    ],
  });
  assert.equal(checkFreshReview(commentedLater).status, "FAIL");
  const approvedLater = data({
    reviews: [
      review("CHANGES_REQUESTED", "2026-11-30T10:00:00Z"),
      review("APPROVED", "2026-11-30T11:00:00Z"),
    ],
  });
  assert.equal(checkFreshReview(approvedLater).status, "PASS");
});

test("a skipped, neutral or cancelled CodeRabbit check is not a review", () => {
  for (const [conclusion, title] of [
    ["skipped", "Review paused"],
    ["neutral", "Nothing to do"],
    ["cancelled", "Review cancelled"],
  ]) {
    const paused = data({
      checkRuns: [{ ...CODERABBIT_RUN, conclusion, output: { title } }],
    });
    assert.equal(coderabbitState(paused).state, "skipped", conclusion);
    const outcome = checkCodeRabbit(paused);
    assert.equal(outcome.status, "FAIL", conclusion);
    assert.match(outcome.details[0], ASK_RABBIT);
  }
  const reviewedAnyway = data({
    checkRuns: [{ ...CODERABBIT_RUN, conclusion: "skipped" }],
    reviews: [
      {
        body: "",
        commit_id: HEAD,
        submitted_at: "2026-11-30T10:00:00Z",
        user: RABBIT,
      },
    ],
  });
  assert.equal(checkCodeRabbit(reviewedAnyway).status, "PASS");
  const pausedButOff = data({
    checkRuns: [{ ...CODERABBIT_RUN, conclusion: "skipped" }],
    config: { coderabbit: "off" },
  });
  assert.equal(checkCodeRabbit(pausedButOff).status, "SKIP");
});

test("a CodeRabbit summary ending at the head beats a later 'No files to review' reply", () => {
  const MARKER =
    "<!-- This is an auto-generated comment: summarize by coderabbit.ai -->\n";
  const SUMMARY = `${MARKER}Reviewing files that changed from the base of the PR and between 44a107d74c84b2bd33205511b45347387a541bd3 and ${HEAD}.`;
  const NO_FILES =
    "No files to review.\n\n> Note: CodeRabbit is an incremental review system and does not re-review already reviewed commits. This command is applicable only when automatic reviews are paused.";
  const skipped = {
    ...CODERABBIT_RUN,
    conclusion: "skipped",
    output: { title: "No files to review" },
  };
  const said = (body, at) => ({
    body,
    created_at: at,
    updated_at: at,
    user: RABBIT,
  });
  const reviewed = data({
    checkRuns: [skipped],
    issueComments: [
      fresh(),
      said(SUMMARY, "2026-12-09T18:26:29Z"),
      said(NO_FILES, "2026-12-09T18:59:19Z"),
    ],
  });
  assert.equal(coderabbitState(reviewed).state, "done");
  assert.equal(checkCodeRabbit(reviewed).status, "PASS");
  // Only the reply, or a summary ending at an older head: still skipped.
  const replyOnly = data({
    checkRuns: [skipped],
    issueComments: [fresh(), said(NO_FILES, "2026-12-09T18:59:19Z")],
  });
  const outcome = checkCodeRabbit(replyOnly);
  assert.equal(outcome.status, "FAIL");
  assert.doesNotMatch(outcome.details[0], ASK_RABBIT);
  const older = data({
    checkRuns: [skipped],
    issueComments: [
      fresh(),
      said(SUMMARY.replace(HEAD, OLD), "2026-12-09T18:26:29Z"),
    ],
  });
  assert.equal(checkCodeRabbit(older).status, "FAIL");
  assert.match(checkCodeRabbit(older).details[0], ASK_RABBIT);
  // A chat reply repeating the sentence, without the summary marker, or a
  // short-prefix range end, does not count.
  const chat = data({
    checkRuns: [skipped],
    issueComments: [
      fresh(),
      said(SUMMARY.replace(MARKER, ""), "2026-12-09T18:26:29Z"),
    ],
  });
  assert.equal(checkCodeRabbit(chat).status, "FAIL");
  const short = data({
    checkRuns: [skipped],
    issueComments: [
      fresh(),
      said(SUMMARY.replace(HEAD, HEAD.slice(0, 7)), "2026-12-09T18:26:29Z"),
    ],
  });
  assert.equal(checkCodeRabbit(short).status, "FAIL");
  // A member quoting the summary does not count.
  const spoof = data({
    checkRuns: [skipped],
    issueComments: [
      fresh(),
      {
        ...said(SUMMARY, "2026-12-09T18:26:29Z"),
        user: { login: "someone", type: "User" },
      },
    ],
  });
  assert.equal(checkCodeRabbit(spoof).status, "FAIL");
});

test("only the pinned Codex app login counts as a Codex app review", () => {
  for (const user of [
    { login: "codex-impostor[bot]", type: "Bot" },
    { login: "chatgpt-codex-connector[bot]", type: "User" },
  ]) {
    const impostor = high({
      reviews: [{ ...appReview("APPROVED"), user }],
    });
    assert.match(
      checkHighRisk(impostor).details.join(" "),
      NO_CROSS,
      user.login
    );
  }
});

test("imported with no script path, the gate prints an error and exits 2", () => {
  const cli = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(pathToFileURL(GATE).href)});`,
    ],
    { encoding: "utf8" }
  );
  assert.equal(cli.status, 2);
  assert.match(cli.stderr, NO_ARGV);
  assert.equal(cli.stdout, "");
});

// Round 5: CodeRabbit's Majors on the round-3 commit.
test("a verdict that names another head blocks (CodeRabbit 4749790344)", () => {
  const stale = data({
    issueComments: [fresh("code-reviewer", HEAD, `clean (head ${OLD})`)],
  });
  assert.equal(checkFreshReview(stale).status, "FAIL");
  const matching = data({
    issueComments: [fresh("code-reviewer", HEAD, `clean (head ${HEAD})`)],
  });
  assert.equal(checkFreshReview(matching).status, "PASS");
});

test("an unreadable label is caught even when another finding parses (4749790373)", () => {
  const mixed = {
    body: `${ARCHITECTURE}\n\nNew layout <img src="https://example.test/critical-16.svg"> Critical`,
    id: 88,
    submitted_at: "2026-11-30T10:00:00Z",
    user: RABBIT,
  };
  assert.equal(parseReviewBody(mixed).length, 2);
  assert.equal(unparsedBodies([mixed]).length, 1);
  const answeredMajor = data({
    issueComments: [
      fresh(),
      comment(
        "CodeRabbit architecture:88:1: Won't fix: one tenant per worker."
      ),
    ],
    reviews: [mixed],
  });
  assert.equal(checkCodeRabbit(answeredMajor).status, "FAIL");
});

test("per-file sections are counted, nitpick and additional alike", () => {
  const body = [
    '<summary><picture><img src="x.svg" alt=""></picture> Nitpick comments: 2</summary>',
    "<summary>apps/web/a.ts: 2</summary>",
    '`1-2`: **<picture><img src="https://example.test/neutral-16.svg" alt=""></picture> Trivial** · **Style**',
    "",
    "**Rename it.**",
    '`9-9`: **<picture><img src="https://example.test/amber-16.svg" alt=""></picture> Minor** · **Style**',
    "",
    "**Shorten it.**",
  ].join("\n");
  const review = {
    body,
    id: 90,
    submitted_at: "2026-11-30T10:00:00Z",
    user: RABBIT,
  };
  assert.deepEqual(
    parseReviewBody(review).map((entry) => [entry.key, entry.section]),
    [
      ["apps/web/a.ts:1-2", "nitpick comments"],
      ["apps/web/a.ts:9-9", "nitpick comments"],
    ]
  );
  assert.deepEqual(unparsedBodies([review]), []);
  const short = {
    ...review,
    body: body.replace("Nitpick comments: 2", "Nitpick comments: 3"),
  };
  assert.equal(unparsedBodies([short]).length, 1);
});

test("a finding that escalates needs a new answer (4749790379)", () => {
  const minor = {
    body: OUTSIDE_DIFF.replaceAll("Major", "Minor").replaceAll(
      "major-16",
      "amber-16"
    ),
    id: 54,
    submitted_at: "2026-11-30T09:00:00Z",
    user: RABBIT,
  };
  const major = {
    body: OUTSIDE_DIFF,
    id: 55,
    submitted_at: "2026-11-30T13:00:00Z",
    user: RABBIT,
  };
  const key = `${OUTSIDE_PATH}:96-105`;
  const early = comment(`CodeRabbit ${key}: Won't fix: only a naming nit.`, {
    created_at: "2026-11-30T10:00:00Z",
  });
  const escalated = data({
    issueComments: [fresh(), early],
    reviews: [minor, major],
  });
  assert.equal(checkCodeRabbit(escalated).status, "FAIL");
  const reanswered = data({
    issueComments: [
      fresh(),
      early,
      comment(
        `CodeRabbit ${key}: Not applicable: the lookup is guarded by hasOwn.`,
        {
          created_at: "2026-11-30T14:00:00Z",
        }
      ),
    ],
    reviews: [minor, major],
  });
  assert.equal(checkCodeRabbit(reanswered).status, "PASS");
  const repeat = data({
    issueComments: [fresh(), early],
    reviews: [
      minor,
      { ...minor, id: 56, submitted_at: "2026-11-30T13:00:00Z" },
    ],
  });
  // A repeat is still open on the later head: it counts from its latest
  // report, so the earlier answer no longer settles it.
  assert.equal(
    bodyFindings(repeat.reviews)[0].created_at,
    "2026-11-30T13:00:00Z"
  );
});

test("a root reply does not clear a finding CodeRabbit posted in the thread (4749790386)", () => {
  const thread = [
    finding(1, "Minor"),
    finding(3, "Major", {
      created_at: "2026-11-30T11:30:00Z",
      in_reply_to_id: 1,
    }),
    reply(4, 1, "Not applicable: both are covered by the guard test.", {
      created_at: "2026-11-30T12:00:00Z",
    }),
  ];
  assert.equal(
    checkCodeRabbit(data({ reviewComments: thread })).status,
    "FAIL"
  );
  const named = data({
    issueComments: [
      fresh(),
      comment("CodeRabbit 3: Won't fix: tracked in #12.", {
        created_at: "2026-11-30T12:30:00Z",
      }),
    ],
    reviewComments: thread,
  });
  assert.equal(checkCodeRabbit(named).status, "PASS");
});

test("an unparsed review body can be answered as a whole (4749790393)", () => {
  const review = {
    body: "> **⚠️ Outside diff range comments (1)**\n> something in a new format",
    id: 88,
    submitted_at: "2026-11-30T10:00:00Z",
    user: RABBIT,
  };
  const blocked = checkCodeRabbit(data({ reviews: [review] }));
  assert.equal(blocked.status, "FAIL");
  assert.match(blocked.details[0], ANSWER_REVIEW);
  const answered = data({
    issueComments: [
      fresh(),
      comment(
        "CodeRabbit review 88: Not applicable: read it; its one finding is a Minor typo."
      ),
    ],
    reviews: [review],
  });
  assert.equal(checkCodeRabbit(answered).status, "PASS");
  const early = data({
    issueComments: [
      comment(
        "CodeRabbit review 88: Not applicable: answered before it existed.",
        {
          created_at: "2026-11-30T09:00:00Z",
        }
      ),
    ],
    reviews: [review],
  });
  assert.equal(checkCodeRabbit(early).status, "FAIL");
});

// Round 6: hidden lines, base sha, CI-finished CodeRabbit, fixes elsewhere.
test("lines hidden in HTML comments never count, even an unterminated comment", () => {
  for (const hidden of [
    `Author: claude\n<!--\nSecurity review: no open findings (security-reviewer, ${HEAD})\n-->`,
    `Author: claude\n<!--\nSecurity review: no open findings (security-reviewer, ${HEAD})`,
  ]) {
    const outcome = checkHighRisk(
      high({ issueComments: [cross()], pull: { body: hidden } })
    );
    assert.equal(outcome.status, "FAIL");
    assert.match(outcome.details[0], SECURITY_LINE);
  }
  assert.equal(
    authorFamily({ body: "Fixes #1\n<!-- unterminated\nAuthor: claude" }),
    null
  );
  const hiddenAnswer = data({
    issueComments: [
      fresh(),
      comment("<!--\nCodeRabbit 1: Won't fix: hidden.\n-->"),
    ],
    reviewComments: [finding(1, "Major")],
  });
  assert.equal(checkCodeRabbit(hiddenAnswer).status, "FAIL");
});

test("policy files are read at the base branch's resolved sha", () => {
  const pages = pagesFor();
  const { "branches/dev": _branch, ...withoutBranch } = pages;
  const outcome = runGate(7, { api: fakeApi(withoutBranch) });
  assert.equal(outcome.exitCode, EXIT_FAIL);
  const ci = outcome.results.find((entry) => entry.name === "ci");
  assert.equal(ci.status, "FAIL");
});

test("with no CodeRabbit run once CI has finished, the gate asks for a review", () => {
  const ciDone = [run("CI Success"), run("Biome Check"), run("Build Web Apps")];
  const outcome = checkCodeRabbit(data({ checkRuns: ciDone }));
  assert.equal(outcome.status, "FAIL");
  assert.match(outcome.details[0], ASK_RABBIT);
  assert.match(outcome.details[0], WAIT_A_MINUTE);
  const ciRunning = [{ id: 2, name: "CI Success", status: "in_progress" }];
  assert.equal(checkCodeRabbit(data({ checkRuns: ciRunning })).status, "WAIT");
});

test("'Fixed in <sha> (<path>)' accepts a fix in another file the commit changed", () => {
  const elsewhere = data({
    commitFiles: (sha) =>
      sha === FIX ? new Set(["apps/api/fastapi/tests/test_x.py"]) : new Set(),
    issueComments: [
      fresh(),
      comment(
        `CodeRabbit 1: Fixed in ${FIX} (apps/api/fastapi/tests/test_x.py)`
      ),
    ],
    reviewComments: [finding(1, "Major")],
  });
  const outcome = checkCodeRabbit(elsewhere);
  assert.equal(outcome.status, "PASS");
  const wrongPath = data({
    commitFiles: (sha) =>
      sha === FIX ? new Set(["apps/api/fastapi/tests/test_x.py"]) : new Set(),
    issueComments: [
      fresh(),
      comment(`CodeRabbit 1: Fixed in ${FIX} (docs/never-touched.md)`),
    ],
    reviewComments: [finding(1, "Major")],
  });
  assert.equal(checkCodeRabbit(wrongPath).status, "FAIL");
});

test("comment stripping cannot be fooled by a comment split around another", () => {
  // One pass of the regex would remove the inner comment and rebuild `<!--`.
  assert.equal(stripComments("a<!<!-- x -->-- hidden -->b"), "ab");
  assert.equal(stripComments("a<!-<!-- -->- open to the end"), "a");
  assert.equal(stripComments("plain"), "plain");
});

test("severity strips nested tags before reading the label", () => {
  assert.equal(severity("<<b>b>Major</b> issue"), "major");
});

const NAMES_SECURITY_REVIEWER = /security-reviewer/u;

test("risk:high needs the security reviewer named, not any reviewer", () => {
  const head = "a".repeat(40);
  const line = (who) => `Security review: no open findings (${who}, ${head})`;
  assert.equal(
    securityReviewerMissing(line("security-reviewer"), head),
    undefined
  );
  assert.match(
    securityReviewerMissing(line("code-reviewer"), head),
    NAMES_SECURITY_REVIEWER
  );
  assert.match(
    securityReviewerMissing(
      line("security-reviewer").replace(head, "b".repeat(40)),
      head
    ),
    NAMES_SECURITY_REVIEWER
  );
});

test("a cross-family record without its own Reviewer: line does not count", () => {
  const record = parseRecord(
    `**Cross-family review: codex**\nHead: ${"a".repeat(40)}\nVerdict: clean`
  );
  assert.equal(record?.reviewer ?? null, null);
});

test("a reviewer name with no known family never counts as cross-family", () => {
  assert.equal(reviewerFamily("arbitrary-reviewer"), null);
  assert.equal(reviewerFamily("code-reviewer"), "claude");
  assert.equal(reviewerFamily("Security-Reviewer"), "claude");
  assert.equal(reviewerFamily("codex"), "codex");
  assert.equal(reviewerFamily("chatgpt-codex-connector[bot]"), "codex");
  assert.equal(reviewerFamily("notcodex-reviewer"), null);
});

test("'Fixed in <sha>' cannot settle a finding that names no file", () => {
  // An architecture finding has no path, so a commit alone proves nothing.
  const pathless = finding(1, "Major", { path: undefined });
  const bare = data({
    reviewComments: [pathless, reply(2, 1, `Fixed in ${FIX}`)],
  });
  assert.equal(answer(pathless, bare, ["1"]), null);
  // Naming the changed file settles it.
  const named = data({
    commitFiles: () => new Set([PATH]),
    reviewComments: [pathless, reply(2, 1, `Fixed in ${FIX} (${PATH})`)],
  });
  assert.notEqual(answer(pathless, named, ["1"]), null);
});

// CodeRabbit retired 10 Dec 2026 (cost): the base-branch setting is "off".
const NO_RABBIT_CONFIG = {
  "contents/scripts/agents/review-gate.json": {
    content: Buffer.from(JSON.stringify({ coderabbit: "off" })).toString(
      "base64"
    ),
  },
};
const withoutRabbit = (overrides = {}) => {
  const base = pagesFor();
  return {
    ...base,
    ...NO_RABBIT_CONFIG,
    [`commits/${HEAD}/check-runs`]: base[`commits/${HEAD}/check-runs`].filter(
      (check) => check.name !== CODERABBIT_RUN.name
    ),
    ...overrides,
  };
};

test("the committed review-gate.json has CodeRabbit off", () => {
  const file = fileURLToPath(new URL("./review-gate.json", import.meta.url));
  assert.equal(JSON.parse(readFileSync(file, "utf8")).coderabbit, "off");
});

test("with CodeRabbit off, a PR with no CodeRabbit review passes the whole gate", () => {
  const outcome = runGate(7, { api: fakeApi(withoutRabbit()) });
  assert.equal(outcome.exitCode, 0, render(7, outcome));
  assert.equal(
    outcome.results.find((r) => r.name === "coderabbit").status,
    "SKIP"
  );
});

test("with CodeRabbit off, every other check stays as strict", () => {
  const exitOf = (overrides) =>
    runGate(7, { api: fakeApi(withoutRabbit(overrides)) });
  // fresh-review: no review record.
  const noReview = exitOf({ "issues/7/comments": [] });
  assert.equal(noReview.exitCode, EXIT_FAIL);
  assert.equal(
    noReview.results.find((r) => r.name === "fresh-review").status,
    "FAIL"
  );
  // ci: a required check still failing.
  const failing = exitOf({
    [`commits/${HEAD}/check-runs`]: [
      run("Biome Check"),
      { ...run("CI Success"), conclusion: "failure" },
    ],
  });
  assert.equal(failing.exitCode, EXIT_FAIL);
  // owner-paths: enforcement files still stop at owner-merge.
  const owner = exitOf({
    "pulls/7/files": [{ filename: ".github/workflows/ci.yml" }],
  });
  assert.equal(owner.exitCode, EXIT_OWNER_MERGE);
  // high-risk: risk:high without the security reviewer still fails.
  const high = exitOf({
    "pulls/7": { ...pagesFor()["pulls/7"], labels: [{ name: "risk:high" }] },
  });
  assert.equal(high.exitCode, EXIT_FAIL);
  assert.equal(
    high.results.find((r) => r.name === "high-risk").status,
    "FAIL"
  );
});
