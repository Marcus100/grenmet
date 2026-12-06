import assert from "node:assert/strict";
import test from "node:test";
import {
  classify,
  collect,
  formatReport,
  marker,
  KINDS,
  openIssues,
} from "./review-findings.mjs";

const NOW = Date.parse("2026-12-06T00:00:00Z");
const DATA_NOTICE = /untrusted PR data/u;

// A fake gh: PR 1 and 2 share a finding; PR 3 has a CodeRabbit comment.
function fakeGh({ existingIssue = false } = {}) {
  const calls = [];
  const gh = (args) => {
    calls.push(args);
    const joined = args.join(" ");
    if (joined.startsWith("pr list")) return "1\n2\n3\n";
    if (joined.includes("issues/1/comments")) {
      return `${JSON.stringify({ body: "Verdict: changes. Line 4 has DD{ in the workflow\n$(rm -rf /)" })}\n`;
    }
    if (joined.includes("issues/2/comments")) {
      return `${JSON.stringify({ body: "Verdict: ok. Mangled workflow expression again." })}\n${JSON.stringify({ body: "no verdict here, unbounded" })}\n`;
    }
    if (joined.includes("pulls/3/comments")) {
      return `${JSON.stringify({ login: "coderabbitai[bot]", body: "The comment is unbounded." })}\n${JSON.stringify({ login: "someone", body: "duplicated script" })}\n`;
    }
    if (joined.includes("/comments")) return "";
    if (joined.startsWith("issue list")) return existingIssue ? "99\n" : "";
    if (joined.startsWith("issue create")) return "https://example.invalid/1\n";
    throw new Error(`unexpected gh call: ${joined}`);
  };
  return { calls, gh };
}

test("classify sorts a finding into kinds", () => {
  assert.deepEqual(classify("has DD{ in it").map((k) => k.id), ["mangled-workflow-expression"]);
  assert.deepEqual(classify("all fine"), []);
});

test("collect reads Verdict comments and CodeRabbit inline comments only", () => {
  const { gh } = fakeGh();
  const entries = collect(gh, 14, NOW);
  const prs = (id) => [...entries.find((e) => e.kind.id === id).prs].sort();
  assert.deepEqual(prs("mangled-workflow-expression"), [1, 2]);
  assert.deepEqual(prs("unbounded-size"), [3]);
  assert.deepEqual(prs("duplicated-script"), []);
});

test("report prints a line per kind and marks excerpts as data", () => {
  const { gh } = fakeGh();
  const report = formatReport(collect(gh, 14, NOW), 14);
  assert.match(report, /2 {2}mangled workflow expression {2}#1 #2/u);
  assert.match(report, DATA_NOTICE);
  assert.equal(report.split("\n").filter((l) => l.includes("  ")).length >= KINDS.length, true);
});

test("default run only reads: no issue is created", () => {
  const { calls, gh } = fakeGh();
  collect(gh, 14, NOW);
  assert.equal(calls.some((a) => a[0] === "issue"), false);
});

test("open-issues opens one issue for a kind seen twice, without comment text", () => {
  const { calls, gh } = fakeGh();
  const opened = openIssues(gh, collect(gh, 14, NOW), 14);
  assert.deepEqual(opened, ["mangled-workflow-expression"]);
  const create = calls.find((a) => a[0] === "issue" && a[1] === "create");
  const body = create[create.indexOf("--body") + 1];
  assert.ok(body.includes(marker(KINDS[0])));
  assert.equal(body.includes("rm -rf"), false);
});

test("open-issues skips a kind that already has an open issue", () => {
  const { calls, gh } = fakeGh({ existingIssue: true });
  assert.deepEqual(openIssues(gh, collect(gh, 14, NOW), 14), []);
  assert.equal(calls.some((a) => a[1] === "create"), false);
});
