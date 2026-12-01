import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  commitsWithCoAuthor,
  findCoAuthored,
  parseLog,
} from "./check-commit-trailers.mjs";

const SCRIPT = fileURLToPath(
  new URL("./check-commit-trailers.mjs", import.meta.url)
);
const TRAILER = ["Co", "Authored", "By"].join("-");
const flagged = (...messages) =>
  commitsWithCoAuthor(
    messages.map((message, i) => ({ message, sha: `s${i}` }))
  ).map(({ sha }) => sha);

test("a co-author trailer line fails in any case and spacing", () => {
  assert.deepEqual(
    flagged(
      `fix: a\n\n${TRAILER}: Someone <someone@example.invalid>`,
      `fix: b\n\nRefs #1\n${TRAILER.toLowerCase()}: x <x@example.invalid>\n`,
      `fix: c\n\n  ${TRAILER.toUpperCase()} : y <y@example.invalid>`
    ),
    ["s0", "s1", "s2"]
  );
});

test("clean messages and mid-line mentions pass", () => {
  assert.deepEqual(
    flagged(
      "feat: x\n\nFixes #2",
      `docs: explain why commits carry no ${TRAILER}: trailer`,
      "chore: other trailers\n\nSigned-off-by: a <a@example.invalid>",
      ""
    ),
    []
  );
});

test("git log -z records parse into sha and full message", () => {
  const out = "aaa\nfix: one\n\nbody\n\u0000bbb\nmerge: two\n\u0000";
  assert.deepEqual(parseLog(out), [
    { message: "fix: one\n\nbody\n", sha: "aaa" },
    { message: "merge: two\n", sha: "bbb" },
  ]);
  assert.deepEqual(parseLog(""), []);
});

test("old record separators inside a message cannot split off the trailer", () => {
  // The first version split on \u001e and \u001f, which a message can carry.
  const message = `fix: x\n\u001e\n${TRAILER}: Bot <bot@example.invalid>\n`;
  assert.deepEqual(
    findCoAuthored(`aaa\n${message}\u0000`).map(({ sha }) => sha),
    ["aaa"]
  );
  // A record with no sha line still fails the range.
  assert.equal(
    findCoAuthored(`\n${TRAILER}: Bot <bot@example.invalid>`).length,
    1
  );
  assert.deepEqual(findCoAuthored("aaa\nfix: clean\n\u0000"), []);
});

test("the range check fails only on the commit with the trailer", () => {
  const dir = mkdtempSync(join(tmpdir(), "commit-trailers-"));
  const env = {
    ...process.env,
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_AUTHOR_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
  };
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8", env });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  // Plumbing commits: no hooks, no signing, no user config needed.
  let parent = "";
  const commit = (message) => {
    writeFileSync(join(dir, "f.txt"), message);
    git("add", "f.txt");
    const tree = git("write-tree");
    const args = ["commit-tree", tree, "-m", message];
    if (parent) args.push("-p", parent);
    parent = git(...args);
    return parent;
  };
  const check = (base, head) =>
    spawnSync(process.execPath, [SCRIPT, "--base", base, "--head", head], {
      cwd: dir,
      encoding: "utf8",
    });
  try {
    git("init", "-q");
    const base = commit("chore: base");
    const clean = commit("feat: clean\n\nFixes #1");
    const ok = check(base, clean);
    assert.equal(ok.status, 0, ok.stderr);
    const bad = commit(`fix: tagged\n\n${TRAILER}: Bot <bot@example.invalid>`);
    const failed = check(base, bad);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, new RegExp(bad.slice(0, 12), "u"));
    assert.doesNotMatch(failed.stderr, new RegExp(clean.slice(0, 12), "u"));
    // The old separators in a real commit message: still caught.
    const sneaky = commit(
      `fix: sneaky\n\n\u001e\n${TRAILER}: Bot <bot@example.invalid>`
    );
    const caught = check(clean, sneaky);
    assert.equal(caught.status, 1, caught.stdout);
    assert.match(caught.stderr, new RegExp(sneaky.slice(0, 12), "u"));
    assert.equal(check("no-such-ref", bad).status, 2);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});

test("a message file is checked the same way, and bad arguments exit 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "commit-trailers-msg-"));
  try {
    const file = join(dir, "MSG");
    const run = (...args) =>
      spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    writeFileSync(file, `fix: x\n\n${TRAILER}: Bot <bot@example.invalid>\n`);
    assert.equal(run("--message-file", file).status, 1);
    writeFileSync(file, "fix: x\n");
    assert.equal(run("--message-file", file).status, 0);
    assert.equal(run("--base", "HEAD").status, 2);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
