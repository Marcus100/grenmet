// Run: node --test packages/pwa-kit/scripts/pages-headers.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  apiOriginIn,
  finishExport,
  headersForApi,
  httpsOriginOf,
  pagesBuildProblem,
} from "./pages-headers.mjs";

const SCRIPT = fileURLToPath(new URL("./pages-headers.mjs", import.meta.url));
const PRODUCTION = "https://api.barrels.gd";
const STAGING = "https://api.staging.barrels.gd";
const HEADERS = [
  "# A comment that mentions https://api.barrels.gd must not change.",
  "/*",
  "  X-Frame-Options: DENY",
  `  Content-Security-Policy: default-src 'self'; connect-src 'self' ${PRODUCTION}; worker-src 'self'`,
  "",
  "/_next/static/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "",
].join("\n");

const NO_ORIGIN = /no connect-src API origin/u;
const NOT_CONNECTED = /NEXT_PUBLIC_API_URL must be the https origin/u;
const WRONG_FOR_MAIN = /production branch \(main\) must build against/u;
const WRONG_FOR_BRANCH = /must not build against the production API/u;
const MISSING = /is missing; run the build first/u;

/** A made-up app folder with a built `out/`. */
function app(headers = HEADERS) {
  const dir = mkdtempSync(join(tmpdir(), "pages-headers-"));
  mkdirSync(join(dir, "public"));
  mkdirSync(join(dir, "out"));
  writeFileSync(join(dir, "public/_headers"), headers);
  writeFileSync(join(dir, "out/_headers"), headers);
  writeFileSync(join(dir, "out/index.html"), "<!doctype html>");
  return dir;
}

const built = (dir) => readFileSync(join(dir, "out/_headers"), "utf8");

test("only an https address gives an origin", () => {
  assert.equal(httpsOriginOf(`${STAGING}/api/v1`), STAGING);
  assert.equal(httpsOriginOf(` ${STAGING} `), STAGING);
  for (const value of [
    undefined,
    "",
    "  ",
    "not a url",
    "http://localhost:8000",
    "http://api.barrels.gd",
  ]) {
    assert.equal(httpsOriginOf(value), null, String(value));
  }
});

test("a staging build swaps the one API origin and nothing else", () => {
  const out = headersForApi(HEADERS, STAGING);
  assert.equal(apiOriginIn(out), STAGING);
  assert.equal(
    out,
    HEADERS.replace(`'self' ${PRODUCTION};`, `'self' ${STAGING};`)
  );
  assert.ok(out.startsWith("# A comment that mentions https://api.barrels.gd"));
});

test("a production or local build leaves the file byte for byte", () => {
  assert.equal(headersForApi(HEADERS, PRODUCTION), HEADERS);
  assert.equal(headersForApi(HEADERS, undefined), HEADERS);
  assert.equal(headersForApi(HEADERS, "http://localhost:8000"), HEADERS);
});

test("a template without an API origin is refused, never shipped", () => {
  assert.throws(
    () => headersForApi("/*\n  X-Frame-Options: DENY\n", STAGING),
    NO_ORIGIN
  );
});

test("local builds are never refused", () => {
  for (const apiUrl of [
    undefined,
    "http://localhost:8000",
    PRODUCTION,
    STAGING,
  ]) {
    assert.equal(
      pagesBuildProblem({
        apiUrl,
        branch: undefined,
        onPages: false,
        productionOrigin: PRODUCTION,
      }),
      null
    );
  }
});

test("a Pages build needs an API and the one that matches its branch", () => {
  const problem = (apiUrl, branch) =>
    pagesBuildProblem({
      apiUrl,
      branch,
      onPages: true,
      productionOrigin: PRODUCTION,
    });
  assert.equal(problem(PRODUCTION, "main"), null);
  assert.equal(problem(STAGING, "staging"), null);
  assert.match(problem(undefined, "main"), NOT_CONNECTED);
  assert.match(problem("http://localhost:8000", "staging"), NOT_CONNECTED);
  assert.match(problem(STAGING, "main"), WRONG_FOR_MAIN);
  assert.match(problem(PRODUCTION, "staging"), WRONG_FOR_BRANCH);
  assert.match(problem(PRODUCTION, "dev"), WRONG_FOR_BRANCH);
  assert.match(problem(PRODUCTION, undefined), WRONG_FOR_BRANCH);
});

test("the export is rewritten in place and the committed file is untouched", () => {
  const dir = app();
  const origin = finishExport(dir, {
    CF_PAGES: "1",
    CF_PAGES_BRANCH: "staging",
    NEXT_PUBLIC_API_URL: STAGING,
  });
  assert.equal(origin, STAGING);
  assert.equal(apiOriginIn(built(dir)), STAGING);
  assert.ok(!built(dir).includes(`'self' ${PRODUCTION}`));
  assert.equal(readFileSync(join(dir, "public/_headers"), "utf8"), HEADERS);
});

test("a refused build leaves out/_headers as the build wrote it", () => {
  const dir = app();
  assert.throws(
    () =>
      finishExport(dir, {
        CF_PAGES: "1",
        CF_PAGES_BRANCH: "staging",
        NEXT_PUBLIC_API_URL: PRODUCTION,
      }),
    WRONG_FOR_BRANCH
  );
  assert.equal(built(dir), HEADERS);
});

test("a folder that was not built is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "pages-headers-"));
  assert.throws(() => finishExport(dir, {}), MISSING);
});

test("the command exits 1 with the reason, and 0 with the origin it allowed", () => {
  const run = (dir, env) =>
    spawnSync(process.execPath, [SCRIPT], {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...env },
    });
  const refused = run(app(), { CF_PAGES: "1", CF_PAGES_BRANCH: "main" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, NOT_CONNECTED);
  const dir = app();
  const ok = run(dir, {
    CF_PAGES: "1",
    CF_PAGES_BRANCH: "staging",
    NEXT_PUBLIC_API_URL: STAGING,
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(ok.stdout.includes(STAGING));
  assert.equal(apiOriginIn(built(dir)), STAGING);
});
