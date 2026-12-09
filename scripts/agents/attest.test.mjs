import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { missingReviewLines } from "../../.claude/hooks/block-dangerous-git.mjs";
import { codeReviews, securityReviews } from "./review-lines.mjs";
import { hasSecurityReview } from "../ops/promote-staging.mjs";
import { EXIT, parseArgs, reviewLine, rewriteBody, run } from "./attest.mjs";
import { GRENMET_REPO } from "../lib/repo.mjs";
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/gu, "\\$&");

const SCRIPT = fileURLToPath(new URL("./attest.mjs", import.meta.url));
const REPO = GRENMET_REPO;
const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
const OLDER = "c".repeat(40);
const TREE = "d".repeat(40);
const OTHER_TREE = "e".repeat(40);
const LINE = reviewLine("security-reviewer", HEAD);

const REFUSED_HEAD = /^REFUSED: the reviewed head is not the live head/mu;
const REVIEWED = /^ {2}reviewed head: b{40}$/mu;
const LIVE = /^ {2}live head: {5}a{40}$/mu;
const WROTE = /^WROTE the line on PR #7$/mu;
const NO_REVIEW_RAN =
  /^attest ran no review: it records what the caller stated \(reviewer security-reviewer, reviewed head a{40}\)\.$/mu;
const DRY_RUN = /^DRY RUN: nothing was written$/mu;
const ALREADY = /^ALREADY CURRENT: Security review: no open findings/mu;
const REFUSED_BASE = /^REFUSED: the base is 'main'/mu;
const REFUSED_CLOSED = /^REFUSED: the PR is MERGED, not open/mu;
const REFUSED_TREES = /^REFUSED: the two commits have different trees/mu;
const REFUSED_NO_OLD_LINE =
  /^REFUSED: the body has no valid Security review line for b{40}/mu;
const REFUSED_REVIEWER = /names reviewer 'security-reviewer', not 'codex'/u;
const CARRIED = /^Carry-over: b{40} and a{40} have the identical tree\.$/mu;
const NOT_CONFIRMED = /^NOT CONFIRMED:/mu;
const WRITE_FAILED = /^WRITE FAILED: denied$/mu;
const REFUSED_EDITED =
  /^REFUSED: the PR body or head changed while attest was running; nothing was written, run it again$/mu;
const OTHER_REPO =
  new RegExp(
    `attest writes only to ${escapeRegExp(GRENMET_REPO)}; to write to someone/else add --allow-other-repo`,
    "u"
  );
const OTHER_REPO_NOTE =
  new RegExp(
    `^Writing outside ${escapeRegExp(GRENMET_REPO)} because --allow-other-repo was given\\.$`,
    "mu"
  );
const UNSAFE_CHARACTERS = ["\u001b", "\r", "\u200b"];
const SECRET = /do-not-print-this-body-text/u;
const USAGE = /Usage: node scripts\/agents\/attest\.mjs/u;
const REVIEWER_RULE = /--reviewer takes a role or tool name/u;
const SHA_RULE = /full 40-character sha/u;
const UNEXPECTED = /unexpected argument/u;

const old = (sha) => reviewLine("security-reviewer", sha);

/**
 * A fake `gh`: one PR whose body the edit command replaces, plus the tree of
 * each commit for --carry-over. Records every call.
 */
function fakeGh({
  body = "Summary.\n",
  head = HEAD,
  base = "dev",
  state = "OPEN",
  trees = {},
  editFails = false,
  headMovesTo,
  editedMeanwhile,
} = {}) {
  const calls = [];
  const pr = { body, head };
  let views = 0;
  const ok = (stdout) => ({ status: 0, stderr: "", stdout });
  const gh = (args, options = {}) => {
    calls.push({ args, input: options.input });
    const [group, action] = args;
    if (group === "pr" && action === "view") {
      // Someone else edits the body between attest's first and second read.
      views++;
      if (views === 2 && editedMeanwhile) pr.body = editedMeanwhile;
      return ok(
        JSON.stringify({
          baseRefName: base,
          body: pr.body,
          headRefOid: pr.head,
          number: 7,
          state,
        })
      );
    }
    if (group === "pr" && action === "edit") {
      if (editFails) return { status: 1, stderr: "denied\n", stdout: "" };
      pr.body = readFileSync(args[args.indexOf("--body-file") + 1], "utf8");
      if (headMovesTo) pr.head = headMovesTo;
      return ok("");
    }
    if (group === "api" && action.includes("/git/commits/")) {
      const tree = trees[action.split("/").at(-1)];
      return tree ? ok(`${tree}\n`) : { status: 1, stderr: "nope", stdout: "" };
    }
    return { status: 1, stderr: `unexpected gh ${args.join(" ")}`, stdout: "" };
  };
  return { calls, gh, pr };
}

function attest(
  extra,
  scenario,
  reviewedHead = HEAD,
  reviewer = "security-reviewer"
) {
  const fake = fakeGh(scenario);
  const out = [];
  const exitCode = run(
    ["7", "--reviewer", reviewer, "--reviewed-head", reviewedHead, ...extra],
    { gh: fake.gh, log: (text) => out.push(text) }
  );
  const edits = fake.calls.filter(({ args }) => args[1] === "edit");
  return { ...fake, edits, exitCode, text: out.join("\n") };
}

test("a body with no line gets one appended, alone on its line", () => {
  const { exitCode, text, pr, edits } = attest([], {
    body: "Summary.\n\ndo-not-print-this-body-text",
  });
  assert.equal(exitCode, EXIT.OK);
  assert.equal(pr.body, `Summary.\n\ndo-not-print-this-body-text\n\n${LINE}\n`);
  assert.match(text, WROTE);
  assert.match(text, NO_REVIEW_RAN);
  assert.ok(text.includes(`+ ${LINE}`));
  assert.doesNotMatch(text, SECRET);
  assert.deepEqual(edits[0].args.slice(0, 6), [
    "pr",
    "edit",
    "7",
    "--repo",
    REPO,
    "--body-file",
  ]);
  assert.equal(hasSecurityReview(pr.body, HEAD), true);
  assert.deepEqual(missingReviewLines(pr.body, HEAD), []);
});

test("an empty body becomes just the line", () => {
  assert.equal(attest([], { body: "" }).pr.body, `${LINE}\n`);
});

test("a body with two old lines keeps exactly one, for the live head", () => {
  const body = `Intro\r\n${old(OLD)}\r\nMiddle\r\n  security review: pending\r\nEnd`;
  const { exitCode, text, pr } = attest([], { body });
  assert.equal(exitCode, EXIT.OK);
  assert.equal(pr.body, `Intro\r\n${LINE}\r\nMiddle\r\nEnd`);
  assert.ok(text.includes(`- ${old(OLD)}`));
  assert.ok(text.includes("- security review: pending"));
  assert.equal(hasSecurityReview(pr.body, OLD), false);
  assert.equal(hasSecurityReview(pr.body, HEAD), true);
});

test("refuses when the reviewed head is not the live head, printing both", () => {
  const { exitCode, text, edits, pr } = attest(
    [],
    { body: `Body\n${old(OLD)}\n` },
    OLD
  );
  assert.equal(exitCode, EXIT.REFUSED);
  assert.match(text, REFUSED_HEAD);
  assert.match(text, REVIEWED);
  assert.match(text, LIVE);
  assert.deepEqual(edits, []);
  assert.equal(pr.body, `Body\n${old(OLD)}\n`);
});

test("--dry-run prints the change and writes nothing", () => {
  const body = `Body\n${old(OLD)}\n`;
  const { exitCode, text, edits, pr } = attest(["--dry-run"], { body });
  assert.equal(exitCode, EXIT.OK);
  assert.match(text, DRY_RUN);
  assert.ok(text.includes(`- ${old(OLD)}`));
  assert.ok(text.includes(`+ ${LINE}`));
  assert.deepEqual(edits, []);
  assert.equal(pr.body, body);
});

test("a body that already has the exact line is left alone", () => {
  const { exitCode, text, edits } = attest([], { body: `Body\n\n${LINE}\n` });
  assert.equal(exitCode, EXIT.OK);
  assert.match(text, ALREADY);
  assert.deepEqual(edits, []);
});

test("refuses a PR into main or staging, and a PR that is not open", () => {
  const main = attest([], { base: "main" });
  assert.equal(main.exitCode, EXIT.REFUSED);
  assert.match(main.text, REFUSED_BASE);
  assert.deepEqual(main.edits, []);
  const merged = attest([], { state: "MERGED" });
  assert.equal(merged.exitCode, EXIT.REFUSED);
  assert.match(merged.text, REFUSED_CLOSED);
  assert.deepEqual(merged.edits, []);
});

test("--carry-over moves the line only when both commits share one tree", () => {
  const body = `Body\n${old(OLD)}\n`;
  const same = attest(
    ["--carry-over"],
    { body, trees: { [HEAD]: TREE, [OLD]: TREE } },
    OLD
  );
  assert.equal(same.exitCode, EXIT.OK);
  assert.match(same.text, CARRIED);
  assert.match(same.text, WROTE);
  assert.equal(same.pr.body, `Body\n${LINE}\n`);

  const changed = attest(
    ["--carry-over"],
    { body, trees: { [HEAD]: TREE, [OLD]: OTHER_TREE } },
    OLD
  );
  assert.equal(changed.exitCode, EXIT.REFUSED);
  assert.match(changed.text, REFUSED_TREES);
  assert.deepEqual(changed.edits, []);

  const unknown = attest(
    ["--carry-over"],
    { body, trees: { [HEAD]: TREE } },
    OLD
  );
  assert.equal(unknown.exitCode, EXIT.REFUSED);
  assert.deepEqual(unknown.edits, []);
});

test("--carry-over never invents a line or changes the reviewer", () => {
  const trees = { [HEAD]: TREE, [OLD]: TREE };
  const none = attest(["--carry-over"], { body: "Body\n", trees }, OLD);
  assert.equal(none.exitCode, EXIT.REFUSED);
  assert.match(none.text, REFUSED_NO_OLD_LINE);
  const older = attest(
    ["--carry-over"],
    { body: `Body\n${old(OLDER)}\n`, trees },
    OLD
  );
  assert.equal(older.exitCode, EXIT.REFUSED);
  const renamed = attest(
    ["--carry-over"],
    { body: `Body\n${old(OLD)}\n`, trees },
    OLD,
    "codex"
  );
  assert.equal(renamed.exitCode, EXIT.REFUSED);
  assert.match(renamed.text, REFUSED_REVIEWER);
  for (const result of [none, older, renamed])
    assert.deepEqual(result.edits, []);
});

test("a write that failed or a head that moved is reported, not claimed", () => {
  const failed = attest([], { editFails: true });
  assert.equal(failed.exitCode, EXIT.UNCONFIRMED);
  assert.match(failed.text, WRITE_FAILED);
  const moved = attest([], { headMovesTo: OLD });
  assert.equal(moved.exitCode, EXIT.UNCONFIRMED);
  assert.match(moved.text, NOT_CONFIRMED);
  assert.doesNotMatch(moved.text, WROTE);
});

test("a body someone else edited meanwhile is not overwritten", () => {
  const theirs = "Summary.\n\nA sentence someone else just added.\n";
  const { exitCode, text, edits, pr } = attest([], {
    editedMeanwhile: theirs,
  });
  assert.equal(exitCode, EXIT.REFUSED);
  assert.match(text, REFUSED_EDITED);
  assert.doesNotMatch(text, WROTE);
  assert.deepEqual(edits, []);
  assert.equal(pr.body, theirs);
});

test("another repository needs --allow-other-repo, and says so when used", () => {
  const args = ["7", "--reviewer", "x", "--reviewed-head", HEAD];
  assert.throws(
    () => parseArgs([...args, "--repo", "someone/else"]),
    OTHER_REPO
  );
  assert.equal(
    parseArgs([...args, "--repo", GRENMET_REPO.toUpperCase()]).repo,
    GRENMET_REPO.toUpperCase()
  );
  const { exitCode, text, edits } = attest(
    ["--repo", "someone/else", "--allow-other-repo"],
    {}
  );
  assert.equal(exitCode, EXIT.OK);
  assert.match(text, OTHER_REPO_NOTE);
  assert.deepEqual(edits[0].args.slice(0, 5), [
    "pr",
    "edit",
    "7",
    "--repo",
    "someone/else",
  ]);
});

test("a replaced line cannot add lines or hidden characters to the output", () => {
  const { text } = attest(["--dry-run"], {
    body: "Security review: old\u001b[2J\u200b text\rREFUSED\n",
  });
  for (const character of UNSAFE_CHARACTERS)
    assert.equal(text.includes(character), false);
  assert.ok(text.includes("- Security review: old [2J  text REFUSED"));
});

test("lines in a code fence or an HTML comment are examples and stay", () => {
  const body = [
    "Sample output:",
    "```text",
    old(OLD),
    "```",
    "<!--",
    old(OLDER),
    "-->",
    old(OLD),
    "",
  ].join("\n");
  const { body: next, removed } = rewriteBody(body, LINE);
  assert.deepEqual(removed, [old(OLD)]);
  assert.equal(
    next,
    [
      "Sample output:",
      "```text",
      old(OLD),
      "```",
      "<!--",
      old(OLDER),
      "-->",
      LINE,
      "",
    ].join("\n")
  );
});

test("the written line passes the staging gate and the merge hook", () => {
  for (const reviewer of ["security-reviewer", "codex", "claude.security_2"]) {
    const { body } = rewriteBody("Body", reviewLine(reviewer, HEAD));
    assert.equal(hasSecurityReview(body, HEAD), true, reviewer);
    assert.deepEqual(missingReviewLines(body, HEAD), [], reviewer);
  }
});

test("arguments: the reviewer and the full sha are required and checked", () => {
  const good = [
    "7",
    "--reviewer",
    "security-reviewer",
    "--reviewed-head",
    HEAD,
  ];
  assert.equal(parseArgs(good).reviewedHead, HEAD);
  assert.equal(parseArgs([...good, "--dry-run"]).dryRun, true);
  assert.equal(
    parseArgs(["7", "--reviewer", "x", "--reviewed-head", HEAD.toUpperCase()])
      .reviewedHead,
    HEAD
  );
  assert.throws(() => parseArgs(["7", "--reviewed-head", HEAD]), REVIEWER_RULE);
  assert.throws(
    () => parseArgs(["7", "--reviewer", "a, b)", "--reviewed-head", HEAD]),
    REVIEWER_RULE
  );
  assert.throws(
    () => parseArgs(["7", "--reviewer", "x", "--reviewed-head", "abc1234"]),
    SHA_RULE
  );
  assert.throws(() => parseArgs([...good, "--force"]), UNEXPECTED);
});

test("run as a command: bad arguments exit 2 with the usage line", () => {
  const result = spawnSync("node", [SCRIPT, "7"], { encoding: "utf8" });
  assert.equal(result.status, EXIT.USAGE);
  assert.match(result.stderr, USAGE);
});

test("a Code review line is appended in the strict form and parses back", () => {
  const { edits, exitCode, pr } = attest(
    ["--kind", "code"],
    {},
    HEAD,
    "code-reviewer"
  );
  assert.equal(exitCode, EXIT.OK);
  assert.equal(edits.length, 1);
  assert.match(
    pr.body,
    new RegExp(`^Code review: no blocking findings \\(code-reviewer, ${HEAD}\\)$`, "mu")
  );
  assert.deepEqual(codeReviews(pr.body), [
    { reviewer: "code-reviewer", sha: HEAD },
  ]);
  assert.deepEqual(securityReviews(pr.body), []);
});

test("the reviewer code-reviewer defaults to a Code review line", () => {
  const { pr } = attest([], {}, HEAD, "code-reviewer");
  assert.equal(codeReviews(pr.body).length, 1);
});

test("a Code review line replaces the earlier one and leaves the Security line", () => {
  const body = `Summary.\n\n${LINE}\n${reviewLine("code-reviewer", OLD, "code")}\n`;
  const { pr } = attest(["--kind", "code"], { body }, HEAD, "code-reviewer");
  assert.deepEqual(codeReviews(pr.body), [
    { reviewer: "code-reviewer", sha: HEAD },
  ]);
  assert.deepEqual(securityReviews(pr.body), [
    { reviewer: "security-reviewer", sha: HEAD },
  ]);
});

test("a scope paragraph is added, then replaced with its line", () => {
  const first = attest(["--scope", "api routes only"], {});
  assert.match(
    first.pr.body,
    new RegExp(`${HEAD}\\)\\n\\nScope of that review: api routes only\\n$`, "u")
  );
  assert.equal(securityReviews(first.pr.body).length, 1);
  const second = attest(["--scope", "all files"], {
    body: first.pr.body.replaceAll(HEAD, OLD),
  });
  assert.equal(second.pr.body.match(/Scope of that review:/gu).length, 1);
  assert.match(second.pr.body, /Scope of that review: all files/u);
  assert.deepEqual(securityReviews(second.pr.body), [
    { reviewer: "security-reviewer", sha: HEAD },
  ]);
});

test("a Code review line refuses --carry-over and a findings verdict writes nothing", () => {
  const carry = attest(["--kind", "code", "--carry-over"], {}, OLD, "code-reviewer");
  assert.equal(carry.exitCode, EXIT.REFUSED);
  assert.equal(carry.edits.length, 0);
  const findings = attest(["--verdict", "findings"], {});
  assert.equal(findings.exitCode, EXIT.REFUSED);
  assert.equal(findings.edits.length, 0);
  assert.match(findings.text, /the verdict is 'findings'/u);
});

test("the body reaches gh from a temp file, not stdin, and a bad scope is refused", () => {
  const { calls } = attest([], {});
  const edit = calls.find(({ args }) => args[1] === "edit");
  assert.notEqual(edit.args[edit.args.indexOf("--body-file") + 1], "-");
  assert.equal(edit.input, undefined);
  assert.throws(
    () => parseArgs(["7", "--reviewer", "codex", "--reviewed-head", HEAD, "--scope", "a\nb"]),
    /--scope takes one line/u
  );
});

test("a scope that could open a comment or a fence is refused", () => {
  for (const scope of ["a <!-- b", "a --> b", "a --!> b", "a <! b", "a ``` b", "a ~~~ b"]) {
    assert.throws(
      () => parseArgs(["7", "--reviewer", "codex", "--reviewed-head", HEAD, "--scope", scope]),
      /--scope takes one line/u,
      scope
    );
  }
});
