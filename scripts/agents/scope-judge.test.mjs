import assert from "node:assert/strict";
import test from "node:test";
import { areaOf, EXIT, judge, parseArgs, run } from "./scope-judge.mjs";

const OUT_LINE = /OUT-OF-SCOPE/u;
const quiet = (_line) => undefined;
const known = new Map([
  ["cap", "api:cap"],
  ["aviationmet", "api:aviationmet"],
  ["auth", "api:auth"],
  ["gaa-admin", "apps/web/gaa-admin"],
]);

test("areaOf maps paths and leaves shared files out", () => {
  assert.equal(areaOf("apps/api/fastapi/src/cap/service.py"), "api:cap");
  assert.equal(areaOf("apps/api/fastapi/tests/cap/test_x.py"), "api:cap");
  assert.equal(areaOf("apps/web/gaa-admin/src/a.tsx"), "apps/web/gaa-admin");
  assert.equal(areaOf("apps/api/fastapi/openapi.json"), null);
  assert.equal(areaOf("packages/api-client/src/gen/x.ts"), null);
  assert.equal(areaOf("docs/agents/workflow.md"), null);
});

test("changes inside the declared domain are in scope", () => {
  const r = judge({
    issueText: "Fix cancel in apps/api/fastapi/src/cap",
    files: [
      "apps/api/fastapi/src/cap/service.py",
      "apps/api/fastapi/tests/cap/test_a.py",
      "apps/api/fastapi/openapi.json",
    ],
    known,
  });
  assert.equal(r.verdict, "in-scope");
});

test("another domain is out of scope", () => {
  const r = judge({
    issueText: "cap: split cancel key",
    files: ["apps/api/fastapi/src/cap/a.py", "apps/api/fastapi/src/auth/b.py"],
    known,
  });
  assert.equal(r.verdict, "out-of-scope");
  assert.deepEqual(
    r.findings.map((f) => f.path),
    ["apps/api/fastapi/src/auth/b.py"]
  );
});

test("an owner-merge path is flagged unless the issue names it", () => {
  const files = ["scripts/agents/x.mjs"];
  assert.equal(
    judge({ issueText: "cap work", files, known }).verdict,
    "out-of-scope"
  );
  assert.equal(
    judge({ issueText: "extend scripts/agents/ with a judge", files, known })
      .verdict,
    "in-scope"
  );
});

test("an issue that names no area is advisory only", () => {
  const r = judge({
    issueText: "make it faster",
    files: ["apps/web/gaa-admin/a.ts"],
    known,
  });
  assert.equal(r.verdict, "unknown");
});

test("--allow skips a prefix", () => {
  const r = judge({
    issueText: "cap",
    files: ["apps/api/fastapi/src/auth/b.py"],
    known,
    allow: ["apps/api/fastapi/src/auth/"],
  });
  assert.equal(r.verdict, "in-scope");
});

test("parseArgs needs an issue and rejects stray arguments", () => {
  assert.throws(() => parseArgs([]));
  assert.throws(() => parseArgs(["7", "oops"]));
  assert.equal(parseArgs(["7", "--branch", "b"]).branch, "b");
});

test("run uses injected gh and git and returns the exit code", () => {
  const lines = [];
  const gh = () =>
    JSON.stringify({ title: "cap bug", body: "in src/cap", labels: [] });
  const git = (args) => {
    assert.deepEqual(args, ["diff", "--name-only", "origin/dev...HEAD"]);
    return "apps/api/fastapi/src/cap/a.py\napps/api/fastapi/src/auth/b.py\n";
  };
  const code = run(["12"], { gh, git, known, out: (l) => lines.push(l) });
  assert.equal(code, EXIT.OUT);
  assert.match(lines[0], OUT_LINE);
  const ok = run(["12"], {
    gh,
    git: () => "apps/api/fastapi/src/cap/a.py\n",
    known,
    out: quiet,
  });
  assert.equal(ok, EXIT.INSCOPE);
});

test("a gh failure is a usage error, not a pass", () => {
  const code = run(["12"], {
    gh: () => {
      throw new Error("down");
    },
    git: () => "",
    known,
    out: quiet,
  });
  assert.equal(code, EXIT.USAGE);
});
