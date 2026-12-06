import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { judge, parseArgs, run } from "./worktree-sweep.mjs";

const TIP = "tip";

/** Fake git keyed by worktree name. */
function fakeGit(state, calls) {
  return (cwd, args) => {
    calls.push([cwd, ...args]);
    const name = cwd.split("/").pop();
    const wt = state[name] ?? state[(args[2] ?? "").split("/").pop()] ?? Object.values(state).find((w) => w.head === args[2]);
    const cmd = args.join(" ");
    if (cmd === "fetch -q origin dev") return { status: 0, stdout: "" };
    if (cmd === "rev-parse origin/dev") return { status: 0, stdout: TIP };
    if (cmd === "rev-parse HEAD") return { status: 0, stdout: wt.head };
    if (cmd.startsWith("status")) return { status: 0, stdout: wt.dirty ? " M file" : "" };
    if (cmd.startsWith("merge-base")) return { status: wt.merged ? 0 : 1, stdout: "" };
    if (cmd.startsWith("worktree remove")) return { status: wt.refuse ? 1 : 0, stdout: "" };
    return { status: 1, stdout: "" };
  };
}

function setup(names) {
  const root = mkdtempSync(join(tmpdir(), "sweep-"));
  for (const n of [...names, "claude-managed"]) {
    mkdirSync(join(root, n), { recursive: true });
    if (n !== "claude-managed") mkdirSync(join(root, n, ".git"));
  }
  return root;
}

const STATE = {
  dirty: { dirty: true, head: "a", merged: true },
  gone: { head: "b", merged: true },
  open: { head: "c", merged: false },
  fresh: { head: TIP, merged: true },
  stuck: { head: "d", merged: true, refuse: true },
};

test("dry run removes nothing and says why each is kept", () => {
  const root = setup(Object.keys(STATE));
  const calls = [];
  const lines = [];
  assert.equal(run(["--root", root, "--repo-dir", "/main"], { git: fakeGit(STATE, calls), out: (l) => lines.push(l) }), 0);
  assert.ok(lines.includes("would remove gone: merged into origin/dev, no tracked changes"));
  assert.ok(lines.some((l) => l.startsWith("keep dirty: has tracked changes")));
  assert.ok(lines.some((l) => l.startsWith("keep open: HEAD not merged")));
  assert.ok(lines.some((l) => l.startsWith("keep fresh: HEAD is the origin/dev tip")));
  assert.ok(!lines.some((l) => l.includes("claude-managed")));
  assert.ok(!calls.some((c) => c.includes("remove")));
});

test("--apply removes only merged clean worktrees and never forces", () => {
  const root = setup(Object.keys(STATE));
  const calls = [];
  const lines = [];
  assert.equal(run(["--apply", "--root", root, "--repo-dir", "/main"], { git: fakeGit(STATE, calls), out: (l) => lines.push(l) }), 1);
  const removes = calls.filter((c) => c.includes("remove"));
  assert.equal(removes.length, 2);
  for (const r of removes) assert.ok(!r.some((a) => a.includes("force") || a === "-f"));
  assert.ok(lines.includes("removed gone"));
  assert.ok(lines.some((l) => l.startsWith("keep stuck: git refused")));
});

test("judge and parseArgs", () => {
  assert.equal(judge(fakeGit(STATE, []), "/m", "/x/gone").remove, true);
  assert.ok(parseArgs(["--bogus"]).error);
  assert.equal(parseArgs([]).apply, false);
});
