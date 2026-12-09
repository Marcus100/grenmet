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

import { CHECKS, envInputs, REPO_ROOT, selectFast } from "./fast.mjs";

const PASSED = /guardrails:fast passed/u;
const FAIL_AGENT_CONFIG = /FAIL agent-config/u;
const COMMIT_OR_STASH = /commit or stash/u;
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
  assert.deepEqual(ids(["apps/web/auth/src/lib/env.ts"]), ["env-reference"]);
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
  // The checkout is HEAD; run the scripts under test, committed or not.
  for (const file of [
    "scripts/guardrails/fast.mjs",
    "scripts/docs/env-reference.mjs",
  ])
    copyFileSync(join(REPO_ROOT, file), join(checkout, file));

test.after(() => {
  // The checkout is clean again (each case restores its edit), so a plain
  // remove works; the prune covers a case that died half way.
  if (setup)
    spawnSync("git", ["worktree", "remove", checkout], { cwd: REPO_ROOT });
  rmSync(scratch, { force: true, recursive: true });
  spawnSync("git", ["worktree", "prune"], { cwd: REPO_ROOT });
});

const fast = (...args) =>
  spawnSync(
    "node",
    [join(checkout, "scripts/guardrails/fast.mjs"), "--base", "HEAD", ...args],
    { cwd: checkout, encoding: "utf8" }
  );

/** Edits `file` in the checkout, runs fast, restores the file. */
function failsWith(file, edit, id) {
  const path = join(checkout, file);
  const original = readFileSync(path, "utf8");
  try {
    edit(path);
    const result = fast("--worktree");
    const output = `${result.stdout}${result.stderr}`;
    assert.equal(result.status, 1, output);
    assert.match(output, new RegExp(`FAIL ${id}`, "u"), output);
  } finally {
    writeFileSync(path, original);
  }
}

test("a clean checkout passes", { skip: !setup }, () => {
  // --worktree: the copied script may differ from HEAD until it is committed.
  const result = fast("--worktree");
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
    const result = fast("--worktree");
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

test("env-reference also runs for render-env.py and every module an env file imports", () => {
  const triggered = (path) => ids([path]).includes("env-reference");
  assert.ok(triggered("scripts/production/render-env.py"));
  // Derived from the generator's own import resolution, not a hand list.
  const inputs = envInputs();
  for (const path of [
    "apps/web/auth/src/lib/email-render-secret.ts",
    "apps/web/bookings/src/lib/account-app-url.ts",
  ])
    assert.ok(inputs.has(path), path);
  assert.ok(triggered("apps/web/auth/src/lib/email-render-secret.ts"));
  assert.ok(triggered("apps/web/bookings/src/lib/account-app-url.ts"));
  assert.ok(!triggered("apps/web/bookings/src/lib/format.ts"));
});

test("any deletion or rename runs the agent-config check", () => {
  assert.ok(
    ids(
      ["docs/technical-overview.md"],
      ["docs/technical-overview.md"]
    ).includes("portfolio-map")
  );
  const change = {
    paths: ["docs/technical-overview.md", "docs/overview.md"],
    structural: ["docs/technical-overview.md", "docs/overview.md"],
    deleted: ["docs/technical-overview.md"],
  };
  assert.ok(selectFast(change).some((check) => check.id === "agent-config"));
});

test("deleting a Where-to-Look path fails agent-config", {
  skip: !setup,
}, () => {
  const path = join(checkout, "docs/technical-overview.md");
  const original = readFileSync(path, "utf8");
  try {
    rmSync(path);
    const result = fast("--worktree");
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, FAIL_AGENT_CONFIG);
  } finally {
    writeFileSync(path, original);
  }
});

test("uncommitted changes are refused unless --worktree is given", {
  skip: !setup,
}, () => {
  const path = join(checkout, "docs/env-reference.md");
  const original = readFileSync(path, "utf8");
  try {
    appendFileSync(path, "\nuncommitted\n");
    const result = fast();
    assert.equal(result.status, 2, result.stdout + result.stderr);
    assert.match(result.stderr, COMMIT_OR_STASH);
    assert.equal(result.stdout, "");
  } finally {
    writeFileSync(path, original);
  }
});
