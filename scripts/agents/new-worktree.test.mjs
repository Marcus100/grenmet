import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  buildPlan,
  ensureSkillsLink,
  guidance,
  huskyBin,
  mainRootFrom,
  parseArgs,
  worktreePath,
} from "./new-worktree.mjs";

const HOME = "/home/agent";
const MAIN = "/home/agent/grenmet";

test("a topic alone gets the default branch and base", () => {
  const { options } = parseArgs(["3313-gate"]);
  assert.equal(options.topic, "3313-gate");
  assert.equal(options.branch, "task/3313-gate");
  assert.equal(options.base, "origin/dev");
  assert.equal(options.install, false);
});

test("flags and values are read in any order", () => {
  const { options } = parseArgs([
    "--install",
    "--branch",
    "feat/x",
    "t1",
    "--api",
    "--dry-run",
    "--base",
    "origin/staging",
  ]);
  assert.deepEqual(
    [options.topic, options.branch, options.base],
    ["t1", "feat/x", "origin/staging"]
  );
  assert.ok(options.install && options.api && options.dryRun);
});

test("bad arguments are refused", () => {
  for (const argv of [
    [],
    ["a", "b"],
    ["--nope", "a"],
    ["../escape"],
    ["a/b"],
    ["a..b"],
    ["-x"],
    ["a", "--branch"],
    ["a", "--branch", "--install"],
    ["a", "--branch", "bad..name"],
    ["a", "--branch", "ends/"],
    ["a", "--base", "../x"],
  ]) {
    assert.ok(parseArgs(argv).error, JSON.stringify(argv));
  }
});

test("the worktree path sits under ~/worktrees/<repo>/<topic>", () => {
  assert.equal(
    worktreePath({ home: HOME, mainRoot: MAIN, topic: "t1" }),
    "/home/agent/worktrees/grenmet/t1"
  );
  assert.equal(mainRootFrom("/home/agent/grenmet/.git", "/x"), MAIN);
  assert.equal(mainRootFrom(".git", MAIN), MAIN);
});

test("the plan fetches, adds the worktree from the base, and installs only on request", () => {
  const plain = buildPlan({
    home: HOME,
    mainRoot: MAIN,
    options: parseArgs(["t1"]).options,
  });
  assert.equal(plain.path, "/home/agent/worktrees/grenmet/t1");
  assert.deepEqual(
    plain.steps.map((s) => s.args.slice(2, 4)),
    [
      ["fetch", "-q"],
      ["worktree", "add"],
    ]
  );
  assert.deepEqual(plain.steps[0].args.slice(-2), ["origin", "dev"]);
  assert.deepEqual(plain.steps[1].args.slice(4), [
    "--no-track",
    "-b",
    "task/t1",
    plain.path,
    "origin/dev",
  ]);
  const full = buildPlan({
    home: HOME,
    mainRoot: MAIN,
    options: parseArgs(["t1", "--install", "--api"]).options,
  });
  const heavy = full.steps.slice(2);
  assert.equal(heavy.length, 3);
  for (const step of heavy) {
    assert.ok(step.cmd.endsWith("/.local/bin/heavy"));
    assert.equal(step.cwd, full.path);
  }
  assert.deepEqual(heavy[0].args, ["pnpm", "install", "--frozen-lockfile"]);
  assert.equal(heavy[2].args[0], "uv");
});

test("husky comes from the worktree, else the main checkout, else nothing", () => {
  const own = "/w/node_modules/.bin/husky";
  const main = "/m/node_modules/.bin/husky";
  assert.equal(
    huskyBin({ exists: () => true, mainRoot: "/m", path: "/w" }),
    own
  );
  assert.equal(
    huskyBin({ exists: (p) => p === main, mainRoot: "/m", path: "/w" }),
    main
  );
  assert.equal(
    huskyBin({ exists: () => false, mainRoot: "/m", path: "/w" }),
    null
  );
});

test("the skills link is restored when it is missing or a plain folder", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "new-worktree-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  mkdirSync(join(dir, ".agents", "skills"), { recursive: true });
  writeFileSync(join(dir, ".agents", "skills", "stale.txt"), "x");
  assert.equal(ensureSkillsLink(dir), true);
  assert.equal(
    readlinkSync(join(dir, ".agents", "skills")),
    "../.claude/skills"
  );
  assert.equal(ensureSkillsLink(dir), false);
});

test("the guidance names the worktree, the API env script and the install state", () => {
  const text = guidance("/p", { branch: "b", install: false }).join("\n");
  assert.ok(text.includes("api-env.sh"));
  assert.ok(text.includes("dependencies not installed"));
  const done = guidance("/p", { branch: "b", install: true }).join("\n");
  assert.ok(done.includes("dependencies installed"));
});
