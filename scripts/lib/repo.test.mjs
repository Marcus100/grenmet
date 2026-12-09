import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_REPO,
  GRENMET_REPO,
  parseRemoteUrl,
  resolveRepo,
  validSlug,
} from "./repo.mjs";

test("parses https, ssh and scp forms, with and without .git", () => {
  for (const url of [
    "https://github.com/barrelsgd/grenmet",
    "https://github.com/barrelsgd/grenmet.git",
    "https://x-access-token:abc@github.com/barrelsgd/grenmet.git\n",
    "git@github.com:barrelsgd/grenmet.git",
    "git@github.com:barrelsgd/grenmet",
    "ssh://git@github.com/barrelsgd/grenmet.git",
    "ssh://git@github.com:22/barrelsgd/grenmet.git",
  ]) {
    assert.equal(parseRemoteUrl(url), "barrelsgd/grenmet", url);
  }
});

test("rejects garbage", () => {
  for (const url of ["", "   ", "nonsense", "https://github.com/onlyowner", "/local/path/repo", "../x/y", null, undefined, 5, "https://github.com/a/b/c"]) {
    assert.equal(parseRemoteUrl(url), null, String(url));
  }
  assert.equal(validSlug("a/b c"), null);
  assert.equal(validSlug("../b"), null);
  assert.equal(validSlug("a/b/c"), null);
});

test("env overrides the remote; invalid env falls through", () => {
  const readOrigin = () => "git@github.com:barrelsgd/grenmet.git";
  assert.equal(resolveRepo({ env: { GRENMET_REPO: "o/n" }, readOrigin }), "o/n");
  assert.equal(resolveRepo({ env: { GRENMET_REPO: "bad" }, readOrigin }), "barrelsgd/grenmet");
  assert.equal(resolveRepo({ env: {}, readOrigin }), "barrelsgd/grenmet");
});

test("changing the remote changes the slug; no remote gives the default", () => {
  assert.equal(resolveRepo({ env: {}, readOrigin: () => "https://github.com/a/b.git" }), "a/b");
  assert.equal(resolveRepo({ env: {}, readOrigin: () => "" }), DEFAULT_REPO);
  assert.equal(resolveRepo({ env: {}, readOrigin: () => "garbage" }), DEFAULT_REPO);
});

test("the exported constant is a valid slug", () => {
  assert.ok(validSlug(GRENMET_REPO));
});
