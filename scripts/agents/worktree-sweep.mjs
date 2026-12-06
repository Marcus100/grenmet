#!/usr/bin/env node
// Remove task worktrees whose HEAD is merged into origin/dev and which have no
// tracked changes. Dry run unless --apply. Never forces a removal; prints what
// it kept and why.
//
// Usage: node scripts/agents/worktree-sweep.mjs [--apply] [--root <dir>]
//          [--repo-dir <main checkout>]
// Defaults: root ~/worktrees/grenmet, repo-dir ~/grenmet.

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = new Set(["claude-managed"]);

export function defaultGit(cwd, args) {
  const done = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  return { status: done.status ?? 1, stdout: (done.stdout ?? "").trim() };
}

export function parseArgs(argv) {
  const out = {
    apply: false,
    repoDir: join(homedir(), "grenmet"),
    root: join(homedir(), "worktrees", "grenmet"),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--apply") out.apply = true;
    else if (argv[i] === "--root") out.root = argv[++i];
    else if (argv[i] === "--repo-dir") out.repoDir = argv[++i];
    else return { error: `unknown argument ${argv[i]}` };
  }
  if (!out.root || !out.repoDir) return { error: "usage: worktree-sweep.mjs [--apply] [--root d] [--repo-dir d]" };
  return out;
}

/** Decide one worktree: { remove: true } or { remove: false, why }. */
export function judge(git, repoDir, dir) {
  const head = git(dir, ["rev-parse", "HEAD"]);
  if (head.status !== 0) return { remove: false, why: "not a readable worktree" };
  const dirty = git(dir, ["status", "--porcelain", "--untracked-files=no"]);
  if (dirty.status !== 0) return { remove: false, why: "status unreadable" };
  if (dirty.stdout !== "") return { remove: false, why: "has tracked changes" };
  const tip = git(repoDir, ["rev-parse", "origin/dev"]);
  if (tip.status !== 0) return { remove: false, why: "origin/dev unreadable" };
  if (head.stdout === tip.stdout) return { remove: false, why: "HEAD is the origin/dev tip (new or just merged; kept until dev moves)" };
  const merged = git(repoDir, ["merge-base", "--is-ancestor", head.stdout, "origin/dev"]);
  if (merged.status !== 0) return { remove: false, why: "HEAD not merged into origin/dev" };
  return { remove: true };
}

export function run(argv, { git = defaultGit, out = (l) => console.log(l), list = (d) => readdirSync(d, { withFileTypes: true }) } = {}) {
  const args = parseArgs(argv);
  if (args.error) {
    console.error(args.error);
    return 2;
  }
  if (!existsSync(args.root)) {
    out(`no worktree root at ${args.root}`);
    return 0;
  }
  git(args.repoDir, ["fetch", "-q", "origin", "dev"]);
  let failed = 0;
  for (const entry of list(args.root)) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) continue;
    const dir = join(args.root, entry.name);
    if (!existsSync(join(dir, ".git"))) {
      out(`keep ${entry.name}: not a git worktree`);
      continue;
    }
    const verdict = judge(git, args.repoDir, dir);
    if (!verdict.remove) {
      out(`keep ${entry.name}: ${verdict.why}`);
    } else if (!args.apply) {
      out(`would remove ${entry.name}: merged into origin/dev, no tracked changes`);
    } else {
      const done = git(args.repoDir, ["worktree", "remove", dir]);
      if (done.status === 0) out(`removed ${entry.name}`);
      else {
        failed += 1;
        out(`keep ${entry.name}: git refused removal (untracked or locked files); not forced`);
      }
    }
  }
  if (!args.apply) out("dry run: pass --apply to remove");
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exit(run(process.argv.slice(2)));
