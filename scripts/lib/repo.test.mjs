import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALLOWED_REPOS,
  canonicalRepo,
  DEFAULT_REPO,
  GRENMET_REPO,
  isAllowedRepo,
  parseRemoteUrl,
  resolveRepo,
  validSlug,
} from "./repo.mjs";

test("parses github.com https, ssh and scp forms, with and without .git", () => {
  for (const url of [
    "https://github.com/barrels-grenada/grenmet",
    "https://github.com/barrels-grenada/grenmet.git",
    "https://github.com/barrels-grenada/grenmet/\n",
    "git@github.com:barrels-grenada/grenmet.git",
    "git@github.com:barrels-grenada/grenmet",
    "ssh://git@github.com/barrels-grenada/grenmet.git",
  ]) {
    assert.equal(parseRemoteUrl(url), "barrels-grenada/grenmet", url);
  }
});

test("strips exactly one .git", () => {
  assert.equal(parseRemoteUrl("https://github.com/a/b.git.git"), "a/b.git");
});

test("rejects other hosts, garbage, queries, fragments, traversal, extra segments, leading dash", () => {
  for (const url of [
    "",
    "nonsense",
    "https://evil.com/Marcus100/grenmet",
    "git@evil.com:Marcus100/grenmet.git",
    "ssh://git@evil.com/Marcus100/grenmet.git",
    "https://github.com.evil.com/a/b",
    "https://user@github.com/a/b",
    "http://github.com/a/b",
    "https://github.com/onlyowner",
    "https://github.com/a/b/c",
    "https://github.com/a/b?x=1",
    "https://github.com/a/b#frag",
    "https://github.com/../b",
    "https://github.com/a/..",
    "https://github.com/-a/b",
    "https://github.com/a/-b",
    "/local/path/repo",
    null,
    undefined,
    5,
  ]) {
    assert.equal(parseRemoteUrl(url), null, String(url));
  }
  assert.equal(validSlug("a/b c"), null);
  assert.equal(validSlug("a/b/c"), null);
  assert.equal(validSlug("--repo/x"), null);
});

test("allowlist is case-insensitive and returns canonical case", () => {
  assert.equal(canonicalRepo("marcus100/GRENMET"), "Marcus100/grenmet");
  assert.equal(canonicalRepo("Barrels-Grenada/Grenmet"), "barrels-grenada/grenmet");
  assert.equal(canonicalRepo("someone/else"), null);
  assert.ok(isAllowedRepo("MARCUS100/grenmet"));
  assert.ok(ALLOWED_REPOS.includes(DEFAULT_REPO));
});

test("env overrides the remote; a repo outside the allowlist warns and defaults", () => {
  const origin = () => "git@github.com:barrels-grenada/grenmet.git";
  const warnings = [];
  const warn = (line) => warnings.push(line);
  assert.equal(resolveRepo({ env: { GRENMET_REPO: "marcus100/GRENMET" }, readOrigin: origin, warn }), "Marcus100/grenmet");
  assert.equal(resolveRepo({ env: {}, readOrigin: origin, warn }), "barrels-grenada/grenmet");
  assert.equal(warnings.length, 0);
  assert.equal(resolveRepo({ env: { GRENMET_REPO: "evil/fork" }, readOrigin: origin, warn }), DEFAULT_REPO);
  assert.equal(resolveRepo({ env: { GRENMET_REPO: "bad" }, readOrigin: origin, warn }), DEFAULT_REPO);
  assert.equal(warnings.length, 2);
});

test("remote handling: changed remote changes slug; fork, other host and garbage warn; none is silent default", () => {
  const warnings = [];
  const warn = (line) => warnings.push(line);
  const run = (url) => resolveRepo({ env: {}, readOrigin: () => url, warn });
  assert.equal(run("https://github.com/marcus100/grenmet.git"), "Marcus100/grenmet");
  assert.equal(run("https://github.com/barrels-grenada/grenmet.git"), "barrels-grenada/grenmet");
  assert.equal(run(""), DEFAULT_REPO);
  assert.equal(warnings.length, 0);
  assert.equal(run("https://github.com/fork/grenmet.git"), DEFAULT_REPO);
  assert.equal(run("https://evil.com/Marcus100/grenmet"), DEFAULT_REPO);
  assert.equal(run("garbage"), DEFAULT_REPO);
  assert.equal(warnings.length, 3);
});

test("the exported constant is allowlisted", () => {
  assert.ok(isAllowedRepo(GRENMET_REPO));
});
