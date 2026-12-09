// guardrails:fast (#3144): the selection map, and one fixture per failure that
// used to cost a CI round. Each fixture edits a throwaway checkout of HEAD and
// runs the real command in it, so the existing check, not a copy of its rule,
// is what catches the failure.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CHECKS, REPO_ROOT, selectFast } from "./fast.mjs";

const PASSED = /guardrails:fast passed/u;
const FAIL_PORTFOLIO = /FAIL portfolio-map/u;
const ids = (paths, structural = [], committed = false) =>
  selectFast({ committed, paths, structural }).map((check) => check.id);

test("every check is wired to an existing script or guardrail test", () => {
  assert.deepEqual(
    CHECKS.map((check) => check.id),
    [
      "env-reference",
      "adr-index",
      "api-routes",
      "portfolio-map",
      "agent-config",
      "blast-radius",
    ]
  );
  for (const check of CHECKS) {
    const [, args] =
      typeof check.command === "function"
        ? check.command({ mergeBase: "x" })
        : check.command;
    const file = args.find((arg) => arg.endsWith(".mjs"));
    assert.ok(
      readFileSync(join(REPO_ROOT, file), "utf8").length > 0,
      `${check.id}: ${file}`
    );
  }
});

test("selection runs only the checks a diff touches", () => {
  assert.deepEqual(ids(["docs/env-reference.md"]), [
    "env-reference",
    "adr-index",
  ]);
  assert.deepEqual(ids(["apps/api/fastapi/src/auth/settings.py"]), [
    "env-reference",
  ]);
  assert.deepEqual(ids(["apps/web/gms/src/env.ts"]), ["env-reference"]);
  assert.deepEqual(ids(["docs/adr/0082-passkeys.md"]), ["adr-index"]);
  assert.deepEqual(ids(["apps/web/gms/AGENTS.md"]), [
    "adr-index",
    "agent-config",
  ]);
  assert.deepEqual(ids(["apps/api/fastapi/openapi.json"]), ["api-routes"]);
  assert.deepEqual(ids(["docs/portfolio/repository-delivery-map.md"]), [
    "adr-index",
    "portfolio-map",
  ]);
  assert.deepEqual(ids([".claude/skills/x/SKILL.md"]), [
    "adr-index",
    "agent-config",
  ]);
  assert.deepEqual(ids(["apps/web/gms/src/lib/format.ts"]), []);
});

test("a new or removed path selects the portfolio map, a commit selects blast-radius", () => {
  assert.deepEqual(
    ids(["scripts/new-tool/run.mjs"], ["scripts/new-tool/run.mjs"]),
    ["portfolio-map"]
  );
  assert.deepEqual(ids(["apps/web/gms/src/lib/format.ts"], [], true), [
    "blast-radius",
  ]);
});

test("an unknown diff or --all selects every check", () => {
  assert.equal(selectFast(null).length, CHECKS.length);
  assert.equal(selectFast({ paths: [] }, { all: true }).length, CHECKS.length);
});

// Fixtures: one throwaway checkout of HEAD, edited and restored per case.
const scratch = mkdtempSync(join(tmpdir(), "guardrails-fast-"));
const checkout = join(scratch, "wt");
const created = spawnSync(
  "git",
  ["worktree", "add", "--detach", checkout, "HEAD"],
  { cwd: REPO_ROOT, encoding: "utf8" }
);
const setup = created.status === 0;
if (setup)
  // The checkout is HEAD; run the script under test, committed or not.
  copyFileSync(
    join(REPO_ROOT, "scripts/guardrails/fast.mjs"),
    join(checkout, "scripts/guardrails/fast.mjs")
  );

test.after(() => {
  // The checkout is clean again (each case restores its edit), so a plain
  // remove works; the prune covers a case that died half way.
  if (setup)
    spawnSync("git", ["worktree", "remove", checkout], { cwd: REPO_ROOT });
  rmSync(scratch, { force: true, recursive: true });
  spawnSync("git", ["worktree", "prune"], { cwd: REPO_ROOT });
});

const fast = () =>
  spawnSync(
    "node",
    [join(checkout, "scripts/guardrails/fast.mjs"), "--base", "HEAD"],
    { cwd: checkout, encoding: "utf8" }
  );

/** Edits `file` in the checkout, runs fast, restores the file. */
function failsWith(file, edit, id) {
  const path = join(checkout, file);
  const original = readFileSync(path, "utf8");
  try {
    edit(path);
    const result = fast();
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, output);
    assert.match(output, new RegExp(`FAIL ${id}`, "u"), output);
  } finally {
    writeFileSync(path, original);
  }
}

test("a clean checkout passes and runs nothing", { skip: !setup }, () => {
  const result = fast();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, PASSED);
});

test("#3131: a stale docs/env-reference.md fails", { skip: !setup }, () => {
  failsWith(
    "docs/env-reference.md",
    (path) => appendFileSync(path, "\n| `STALE_FIXTURE_VARIABLE` | x |\n"),
    "env-reference"
  );
});

test("#3113: an ADR citation with no record fails", { skip: !setup }, () => {
  failsWith(
    "docs/agents/workflow.md",
    (path) => appendFileSync(path, "\nSee ADR-9999.\n"),
    "adr-index"
  );
});

test("#3116: a new surface without a portfolio map row fails", {
  skip: !setup,
}, () => {
  const dir = join(checkout, "scripts/zz-fast-fixture");
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, "run.mjs"), "export {};\n");
    const result = fast();
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, output);
    assert.match(output, FAIL_PORTFOLIO, output);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("#3112 and #3119: an AGENTS.md over the Codex byte budget fails", {
  skip: !setup,
}, () => {
  failsWith(
    "apps/web/gms/AGENTS.md",
    (path) => appendFileSync(path, `\n${"x".repeat(70_000)}\n`),
    "agent-config"
  );
});

test("an unknown option exits 2 from any directory", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const result = spawnSync("node", [join(here, "fast.mjs"), "--bogus"], {
    cwd: tmpdir(),
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
});
