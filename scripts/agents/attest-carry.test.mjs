import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { EXIT, parseArgs, reviewLine, run } from "./attest.mjs";
import { reviewLineState } from "./land.mjs";
import { ownPatchId } from "./review-carry.mjs";
import { parseRecord } from "./review-gate.mjs";

const RE_1 = /the PR.s own diff changed|differs from a clean merge/u;
const RE_2 = /not a two-parent merge/u;
const RE_3 = /which is not on origin\/dev/u;
const RE_4 = /no clean review record by security-reviewer/u;
const RE_5 = /is not in this clone/u;
const RE_6 = /origin\/dev is not in this clone/u;

const RE_CODEX = /names reviewer 'codex'/u;
const RE_DRY = /DRY RUN/u;
const RE_REPLACES = /replaces/u;
const RE_40 = /40-character/u;

// Temporary git repositories: origin/dev is a ref in the same clone.
function sh(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function commit(dir, file, text, message) {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
  sh(dir, "add", file);
  sh(dir, "commit", "-q", "-m", message);
  return sh(dir, "rev-parse", "HEAD");
}

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "carry-3142-"));
  sh(dir, "init", "-q", "-b", "dev");
  sh(dir, "config", "user.email", "t@example.test");
  sh(dir, "config", "user.name", "t");
  sh(dir, "config", "commit.gpgsign", "false");
  commit(dir, "base.txt", "one\ntwo\nthree\n", "base");
  sh(dir, "update-ref", "refs/remotes/origin/dev", "HEAD");
  sh(dir, "checkout", "-q", "-b", "feature");
  const A = commit(dir, "feature.txt", "feature\n", "feature work");
  // dev moves on.
  sh(dir, "checkout", "-q", "dev");
  commit(dir, "dev.txt", "dev\n", "dev work");
  sh(dir, "update-ref", "refs/remotes/origin/dev", "HEAD");
  sh(dir, "checkout", "-q", "feature");
  return { A, dir };
}

const gitFor =
  (dir) =>
  (args, { input } = {}) => {
    const r = spawnSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      input,
    });
    return { status: r.status ?? 1, stderr: r.stderr, stdout: r.stdout };
  };

const RECORD = (
  head,
  verdict = "no blocking findings",
  reviewer = "security-reviewer"
) =>
  `**Fresh-context review**\nReviewer: ${reviewer}\nHead: ${head}\nVerdict: ${verdict}\n`;

function fakeGh({ head, body, comments, reviews }) {
  const calls = [];
  const pr = { body };
  const ok = (stdout) => ({ status: 0, stderr: "", stdout });
  const gh = (args) => {
    calls.push(args);
    if (args[0] === "pr" && args[1] === "view")
      return ok(
        JSON.stringify({
          baseRefName: "dev",
          body: pr.body,
          headRefOid: head,
          number: 7,
          state: "OPEN",
        })
      );
    if (args[0] === "api" && args.some((a) => a.endsWith("/pulls/7/reviews")))
      return ok((reviews ?? []).map((c) => JSON.stringify(c)).join("\n"));
    if (args[0] === "api")
      return ok(comments.map((c) => JSON.stringify(c)).join("\n"));
    if (args[0] === "pr" && args[1] === "comment") {
      comments.push({
        author_association: "OWNER",
        body: readFileSync(args[args.indexOf("--body-file") + 1], "utf8"),
        created_at: "2026-12-09T12:00:00Z",
        user: { login: "me", type: "User" },
      });
      return ok("");
    }
    if (args[0] === "pr" && args[1] === "edit") {
      pr.body = readFileSync(args[args.indexOf("--body-file") + 1], "utf8");
      return ok("");
    }
    return { status: 1, stderr: "unexpected", stdout: "" };
  };
  return { calls, gh, pr };
}

function carry({
  dir,
  A,
  B,
  body,
  comments,
  reviews,
  reviewer = "security-reviewer",
}) {
  const fake = fakeGh({
    body: body ?? `Summary.\n\n${reviewLine("security-reviewer", A)}\n`,
    comments: comments ?? [
      {
        author_association: "OWNER",
        body: RECORD(A),
        created_at: "2026-12-09T10:00:00Z",
        user: { login: "me", type: "User" },
      },
    ],
    head: B,
    reviews,
  });
  const out = [];
  const exitCode = run(["7", "--reviewer", reviewer, "--carry-from", A], {
    gh: fake.gh,
    git: gitFor(dir),
    log: (t) => out.push(t),
  });
  return { ...fake, exitCode, text: out.join("\n") };
}

function mergeDev(dir, { edit } = {}) {
  sh(dir, "merge", "-q", "--no-ff", "--no-commit", "origin/dev");
  if (edit)
    writeFileSync(join(dir, "feature.txt"), "feature changed in resolution\n");
  sh(dir, "add", "-A");
  sh(dir, "commit", "-q", "-m", "merge dev");
  return sh(dir, "rev-parse", "HEAD");
}

const cleanup = (dir) => rmSync(dir, { force: true, recursive: true });

test("a merge of dev with the PR diff unchanged carries records and the line", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.OK, r.text);
    assert.match(
      r.pr.body,
      new RegExp(
        `^Security review: no open findings \\(security-reviewer, ${B}\\)$`,
        "mu"
      )
    );
    assert.equal(reviewLineState(r.pr.body, B).present, true);
    const posted = r.calls.filter((c) => c[1] === "comment");
    assert.equal(posted.length, 1);
  } finally {
    cleanup(dir);
  }
});

test("the carried record is a clean gate record for the new head", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const comments = [
      {
        author_association: "OWNER",
        body: RECORD(A),
        created_at: "2026-12-09T10:00:00Z",
        user: { login: "me", type: "User" },
      },
    ];
    const r = carry({ A, B, comments, dir });
    assert.equal(r.exitCode, EXIT.OK, r.text);
    const carried = parseRecord(comments.at(-1).body);
    assert.equal(carried.head, B);
    assert.equal(carried.reviewer, "security-reviewer");
    assert.equal(carried.verdict, "no blocking findings");
    assert.match(comments.at(-1).body, new RegExp(`Carried from: ${A}`, "u"));
  } finally {
    cleanup(dir);
  }
});

test("a merge whose resolution changes the PR diff refuses and writes nothing", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir, { edit: true });
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED);
    assert.match(r.text, RE_1);
    assert.equal(
      r.calls.filter((c) => c[1] === "comment" || c[1] === "edit").length,
      0
    );
  } finally {
    cleanup(dir);
  }
});

test("an extra non-merge commit after the merge refuses", () => {
  const { A, dir } = repo();
  try {
    mergeDev(dir);
    const B = commit(dir, "more.txt", "more\n", "more work");
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED);
    assert.match(r.text, RE_2);
  } finally {
    cleanup(dir);
  }
});

test("a non-merge commit before the merge refuses", () => {
  const { A, dir } = repo();
  try {
    commit(dir, "more.txt", "more\n", "more work");
    const B = mergeDev(dir);
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED);
    assert.match(r.text, RE_2);
  } finally {
    cleanup(dir);
  }
});

test("a merge from a branch that is not on origin/dev refuses", () => {
  const { A, dir } = repo();
  try {
    sh(dir, "checkout", "-q", "-b", "other", "origin/dev");
    commit(dir, "other.txt", "other\n", "other work");
    sh(dir, "checkout", "-q", "feature");
    sh(dir, "merge", "-q", "--no-ff", "-m", "merge other", "other");
    const B = sh(dir, "rev-parse", "HEAD");
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED);
    assert.match(r.text, RE_3);
  } finally {
    cleanup(dir);
  }
});

test("no review record for the reviewed head refuses", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const r = carry({ A, B, comments: [], dir });
    assert.equal(r.exitCode, EXIT.REFUSED);
    assert.match(r.text, RE_4);
  } finally {
    cleanup(dir);
  }
});

test("a record for another head, a blocking record or a stranger's record refuses", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const base = {
      author_association: "OWNER",
      created_at: "2026-12-09T10:00:00Z",
      user: { login: "me", type: "User" },
    };
    for (const comments of [
      [{ ...base, body: RECORD("f".repeat(40)) }],
      [{ ...base, body: RECORD(A, "one major finding remains") }],
      [{ ...base, author_association: "NONE", body: RECORD(A) }],
      [{ ...base, user: { login: "x[bot]", type: "Bot" }, body: RECORD(A) }],
    ]) {
      const r = carry({ A, B, comments, dir });
      assert.equal(r.exitCode, EXIT.REFUSED, r.text);
    }
  } finally {
    cleanup(dir);
  }
});

test("a rewritten branch (reviewed head not an ancestor) refuses", () => {
  const { dir } = repo();
  try {
    const A = "9".repeat(40);
    const B = sh(dir, "rev-parse", "HEAD");
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED);
    assert.match(r.text, RE_5);
  } finally {
    cleanup(dir);
  }
});

test("a missing origin/dev refuses (fail closed on git errors)", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    sh(dir, "update-ref", "-d", "refs/remotes/origin/dev");
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED);
    assert.match(r.text, RE_6);
  } finally {
    cleanup(dir);
  }
});

test("a line for another reviewer refuses; --dry-run writes nothing", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const other = carry({ A, B, body: `${reviewLine("codex", A)}\n`, dir });
    assert.equal(other.exitCode, EXIT.REFUSED);
    assert.match(other.text, RE_CODEX);
    const fake = fakeGh({
      body: `${reviewLine("security-reviewer", A)}\n`,
      comments: [
        {
          author_association: "OWNER",
          body: RECORD(A),
          created_at: "2026-12-09T10:00:00Z",
          user: { login: "me", type: "User" },
        },
      ],
      head: B,
    });
    const out = [];
    const code = run(
      ["7", "--reviewer", "security-reviewer", "--carry-from", A, "--dry-run"],
      { gh: fake.gh, git: gitFor(dir), log: (t) => out.push(t) }
    );
    assert.equal(code, EXIT.OK);
    assert.match(out.join("\n"), RE_DRY);
    assert.equal(
      fake.calls.filter((c) => c[1] === "comment" || c[1] === "edit").length,
      0
    );
  } finally {
    cleanup(dir);
  }
});

test("--carry-from is exclusive with --reviewed-head and needs a full sha", () => {
  const sha = "a".repeat(40);
  assert.throws(
    () =>
      parseArgs([
        "7",
        "--reviewer",
        "security-reviewer",
        "--carry-from",
        sha,
        "--reviewed-head",
        sha,
      ]),
    RE_REPLACES
  );
  assert.throws(
    () =>
      parseArgs([
        "7",
        "--reviewer",
        "security-reviewer",
        "--carry-from",
        "abc",
      ]),
    RE_40
  );
  assert.equal(
    parseArgs(["7", "--reviewer", "security-reviewer", "--carry-from", sha])
      .reviewedHead,
    sha
  );
});

const RE_TREE = /differs from a clean merge|merge base/u;
const RE_NOT_CLEAN = /is not clean/u;
const MEMBER = {
  author_association: "OWNER",
  user: { login: "me", type: "User" },
};

test("an evil merge (-s ours) that drops dev work refuses even with the PR diff unchanged", () => {
  const { A, dir } = repo();
  try {
    sh(
      dir,
      "merge",
      "-q",
      "--no-ff",
      "-s",
      "ours",
      "-m",
      "merge dev (ours)",
      "origin/dev"
    );
    const B = sh(dir, "rev-parse", "HEAD");
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED, r.text);
    assert.match(r.text, RE_TREE);
    assert.equal(
      r.calls.filter((c) => c[1] === "comment" || c[1] === "edit").length,
      0
    );
  } finally {
    cleanup(dir);
  }
});

test("a merge of an older dev commit with two merge bases refuses", () => {
  const { A, dir } = repo();
  try {
    // Criss-cross: two dev commits both merged into feature in different orders.
    sh(dir, "checkout", "-q", "dev");
    const D1 = sh(dir, "rev-parse", "HEAD");
    commit(dir, "dev2.txt", "dev2\n", "dev work 2");
    sh(dir, "update-ref", "refs/remotes/origin/dev", "HEAD");
    sh(dir, "checkout", "-q", "feature");
    sh(dir, "merge", "-q", "--no-ff", "-m", "merge dev 1", D1);
    sh(dir, "checkout", "-q", "-b", "side", "origin/dev");
    sh(dir, "merge", "-q", "--no-ff", "-m", "dev takes feature", "feature");
    const sideTip = sh(dir, "rev-parse", "HEAD");
    sh(dir, "checkout", "-q", "feature");
    sh(dir, "merge", "-q", "--no-ff", "-m", "merge dev 2", "origin/dev");
    const B = sh(dir, "rev-parse", "HEAD");
    sh(dir, "update-ref", "refs/remotes/origin/dev", sideTip);
    const r = carry({ A, B, dir });
    assert.equal(r.exitCode, EXIT.REFUSED, r.text);
  } finally {
    cleanup(dir);
  }
});

test("a whitespace-only change to the PR diff has a different patch-id", () => {
  const { dir } = repo();
  try {
    const base = sh(dir, "rev-parse", "origin/dev");
    sh(dir, "checkout", "-q", "-b", "ws1", base);
    const X = commit(dir, "code.py", "if admin:\n    do()\n", "indented");
    sh(dir, "checkout", "-q", "-b", "ws2", base);
    const Y = commit(dir, "code.py", "if admin:\ndo()\n", "dedented");
    const git = gitFor(dir);
    const a = ownPatchId(git, "origin/dev", X);
    const b = ownPatchId(git, "origin/dev", Y);
    assert.ok(a.id && b.id);
    assert.notEqual(a.id, b.id);
  } finally {
    cleanup(dir);
  }
});

test("a blocking PR review body for the reviewed head refuses", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const reviews = [
      {
        ...MEMBER,
        body: RECORD(A, "one major finding remains"),
        submitted_at: "2026-12-09T11:00:00Z",
      },
    ];
    const r = carry({ A, B, dir, reviews });
    assert.equal(r.exitCode, EXIT.REFUSED, r.text);
    assert.match(r.text, RE_NOT_CLEAN);
  } finally {
    cleanup(dir);
  }
});

test("a blocking record for a head between A and B refuses", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const comments = [
      { ...MEMBER, body: RECORD(A), created_at: "2026-12-09T10:00:00Z" },
      {
        ...MEMBER,
        body: RECORD(B, "one major finding remains"),
        created_at: "2026-12-09T11:00:00Z",
      },
    ];
    const r = carry({ A, B, dir, comments });
    assert.equal(r.exitCode, EXIT.REFUSED, r.text);
    assert.match(r.text, RE_NOT_CLEAN);
  } finally {
    cleanup(dir);
  }
});

test("a later blocking record for A, posted as a review, beats the earlier clean comment", () => {
  const { A, dir } = repo();
  try {
    const B = mergeDev(dir);
    const comments = [
      { ...MEMBER, body: RECORD(A), created_at: "2026-12-09T10:00:00Z" },
    ];
    const reviews = [
      {
        ...MEMBER,
        body: RECORD(A, "blocking: auth bypass"),
        submitted_at: "2026-12-09T12:00:00Z",
      },
    ];
    const r = carry({ A, B, dir, comments, reviews });
    assert.equal(r.exitCode, EXIT.REFUSED, r.text);
  } finally {
    cleanup(dir);
  }
});
