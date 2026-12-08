// Run: node --test packages/pwa-kit/scripts/pages-headers.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  apiOriginIn,
  exportScriptHashes,
  finishExport,
  headerLineProblem,
  headersForApi,
  headersWithScriptHashes,
  httpsOriginOf,
  inlineScriptHashes,
  PAGES_HEADER_LINE_LIMIT,
  pagesBuildProblem,
} from "./pages-headers.mjs";

const SCRIPT = fileURLToPath(new URL("./pages-headers.mjs", import.meta.url));
const PRODUCTION = "https://api.barrels.gd";
const STAGING = "https://api.staging.barrels.gd";
const HEADERS = [
  "# A comment that mentions https://api.barrels.gd must not change.",
  "/*",
  "  X-Frame-Options: DENY",
  `  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; connect-src 'self' ${PRODUCTION}; worker-src 'self'`,
  "",
  "/_next/static/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "",
].join("\n");

const NO_ORIGIN = /no connect-src API origin/u;
const NOT_CONNECTED = /NEXT_PUBLIC_API_URL is not set/u;
const WRONG_FOR_MAIN = /Branch main must build against exactly/u;
const WRONG_FOR_STAGING = /Branch staging must build against exactly/u;
const NOT_A_PAGES_BRANCH = /is not built on Pages/u;
const TEMPLATE_MISMATCH = /public\/_headers allows/u;
const SPACES = /\s+/u;
const MISSING = /is missing; run the build first/u;
const NO_SCRIPT_SRC = /no script-src/u;
const LINE_3_TOO_LONG =
  /line 3 \(Content-Security-Policy\) is 2001 characters/u;
const TOO_LONG =
  /Cloudflare Pages ignores a _headers line over 2000 characters/u;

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

/** The sources of `connect-src` in a `_headers` text, as a list. */
function connectSources(headers) {
  const policy = headers
    .split("\n")
    .find((line) => line.trim().startsWith("Content-Security-Policy:"));
  const directive = policy
    .slice(policy.indexOf(":") + 1)
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.split(SPACES)[0] === "connect-src");
  return directive.split(SPACES).slice(1);
}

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
  assert.deepEqual(connectSources(out), ["'self'", STAGING]);
  assert.deepEqual(connectSources(HEADERS), ["'self'", PRODUCTION]);
  assert.equal(apiOriginIn(out), STAGING);
  // Every other line, the comment that names the production API included, is
  // the same line as before.
  const before = HEADERS.split("\n");
  const after = out.split("\n");
  assert.equal(after.length, before.length);
  for (const [index, line] of after.entries()) {
    if (!line.trim().startsWith("Content-Security-Policy:")) {
      assert.equal(line, before[index]);
    }
  }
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
  assert.match(problem("  ", "staging"), NOT_CONNECTED);
  assert.match(problem(STAGING, "main"), WRONG_FOR_MAIN);
  assert.match(problem(PRODUCTION, "staging"), WRONG_FOR_STAGING);
  assert.match(problem("http://localhost:8000", "staging"), WRONG_FOR_STAGING);
  // Only main and staging are built on Pages at all.
  assert.match(problem(STAGING, "dev"), NOT_A_PAGES_BRANCH);
  assert.match(problem(PRODUCTION, undefined), NOT_A_PAGES_BRANCH);
  assert.match(problem(PRODUCTION, "constructor"), NOT_A_PAGES_BRANCH);
});

test("on Pages the API address must match exactly, never roughly", () => {
  const problem = (apiUrl, branch) =>
    pagesBuildProblem({
      apiUrl,
      branch,
      onPages: true,
      productionOrigin: PRODUCTION,
    });
  for (const [value, branch, reason] of [
    ["https://*", "main", WRONG_FOR_MAIN],
    ["https://*", "staging", WRONG_FOR_STAGING],
    ["https://api.barrels.gd.", "main", WRONG_FOR_MAIN],
    ["https://api.staging.barrels.gd.", "staging", WRONG_FOR_STAGING],
    ["https://api.barrels.gd; script-src *", "main", WRONG_FOR_MAIN],
    [
      "https://api.staging.barrels.gd;evil.example",
      "staging",
      WRONG_FOR_STAGING,
    ],
    ["https://api.staging.example.test", "staging", WRONG_FOR_STAGING],
    [
      "https://api.staging.barrels.gd.example.test",
      "staging",
      WRONG_FOR_STAGING,
    ],
    ["https://api.barrels.gd/", "main", WRONG_FOR_MAIN],
    ["https://API.barrels.gd", "main", WRONG_FOR_MAIN],
  ]) {
    assert.match(problem(value, branch), reason, `${value} on ${branch}`);
  }
  // Surrounding spaces are not part of the value.
  assert.equal(problem(` ${STAGING} `, "staging"), null);
  // A template that allows another production API is refused too.
  assert.match(
    pagesBuildProblem({
      apiUrl: PRODUCTION,
      branch: "main",
      onPages: true,
      productionOrigin: "https://api.example.test",
    }),
    TEMPLATE_MISMATCH
  );
});

test("the export is rewritten in place and the committed file is untouched", () => {
  const dir = app();
  const origin = finishExport(dir, {
    CF_PAGES: "1",
    CF_PAGES_BRANCH: "staging",
    NEXT_PUBLIC_API_URL: STAGING,
  });
  assert.equal(origin, STAGING);
  assert.deepEqual(connectSources(built(dir)), ["'self'", STAGING]);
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
    WRONG_FOR_STAGING
  );
  assert.equal(built(dir), HEADERS);
  for (const value of ["https://*", `${STAGING}.`, `${STAGING};x`]) {
    assert.throws(
      () =>
        finishExport(dir, {
          CF_PAGES: "1",
          CF_PAGES_BRANCH: "staging",
          NEXT_PUBLIC_API_URL: value,
        }),
      WRONG_FOR_STAGING
    );
    assert.equal(built(dir), HEADERS);
  }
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
  assert.equal(ok.stdout.trim(), `out/_headers allows the API at ${STAGING}`);
  assert.deepEqual(connectSources(built(dir)), ["'self'", STAGING]);
});

const hashOf = (text) =>
  `'sha256-${createHash("sha256").update(text, "utf8").digest("base64")}'`;

/** The sources of `script-src` in a `_headers` text, as a list. */
function scriptSources(headers) {
  const line = headers
    .split("\n")
    .find((row) => row.trim().startsWith("Content-Security-Policy:"));
  const directive = line
    .split(";")
    .map((part) => part.trim().replace("Content-Security-Policy: ", ""))
    .find((part) => part.split(SPACES)[0] === "script-src");
  return directive.split(SPACES).slice(1);
}

test("every inline script is hashed; scripts with a src and data blocks are not", () => {
  const html = [
    "<!doctype html><html><head>",
    '<script src="/_next/static/a.js" async></script>',
    "<script>self.__next_f=[]</script>",
    '<script id="x" type="application/json">{"a":1}</script>',
    '<script type="module">import "/x.js"</script>',
    "<script></script>",
    "</head></html>",
  ].join("");
  assert.deepEqual(
    [...inlineScriptHashes(html)].sort(),
    [hashOf("self.__next_f=[]"), hashOf('import "/x.js"')].sort()
  );
});

test("an end tag with spaces or attributes still ends the script", () => {
  const html = "<script>a()</script\t\n bar><script>b()</SCRIPT >";
  assert.deepEqual(
    [...inlineScriptHashes(html)].sort(),
    [hashOf("a()"), hashOf("b()")].sort()
  );
});

test("script-src loses unsafe-inline and gains the hashes, style-src keeps its own", () => {
  // A comment that mentions script-src is not the policy.
  const withComment = `# script-src, so no 'unsafe-inline'\n${HEADERS}`;
  const out = headersWithScriptHashes(withComment, [
    "'sha256-aaa'",
    "'sha256-bbb'",
  ]);
  assert.ok(out.startsWith("# script-src, so no 'unsafe-inline'\n"));
  assert.deepEqual(scriptSources(out), [
    "'self'",
    "'wasm-unsafe-eval'",
    "'sha256-aaa'",
    "'sha256-bbb'",
  ]);
  assert.ok(!scriptSources(out).includes("'unsafe-inline'"));
  assert.deepEqual(connectSources(out), ["'self'", PRODUCTION]);
  assert.throws(
    () => headersWithScriptHashes("/*\n  X-Frame-Options: DENY\n", []),
    NO_SCRIPT_SRC
  );
});

test("the export's pages, 404 included, all contribute their hashes", () => {
  const dir = app();
  mkdirSync(join(dir, "out/sub"));
  writeFileSync(join(dir, "out/index.html"), "<script>one()</script>");
  writeFileSync(join(dir, "out/404.html"), "<script>two()</script>");
  writeFileSync(
    join(dir, "out/sub/index.html"),
    "<script>one()</script><script>three()</script>"
  );
  assert.deepEqual(
    exportScriptHashes(join(dir, "out")),
    [hashOf("one()"), hashOf("two()"), hashOf("three()")].sort()
  );
  finishExport(dir, {});
  const sources = scriptSources(built(dir));
  assert.ok(!sources.includes("'unsafe-inline'"));
  for (const text of ["one()", "two()", "three()"]) {
    assert.ok(sources.includes(hashOf(text)), text);
  }
  // The committed file is untouched.
  assert.equal(readFileSync(join(dir, "public/_headers"), "utf8"), HEADERS);
});

test("the Shop Keeper and Salesbus policies allow no inline script", () => {
  for (const name of ["shopkeeper", "salesbus"]) {
    const file = fileURLToPath(
      new URL(`../../../apps/pwa/${name}/public/_headers`, import.meta.url)
    );
    assert.ok(
      !scriptSources(readFileSync(file, "utf8")).includes("'unsafe-inline'"),
      name
    );
  }
});

test("a line up to the Pages limit passes; one character more is named and refused", () => {
  assert.equal(PAGES_HEADER_LINE_LIMIT, 2000);
  const header = "  Content-Security-Policy: ";
  const fits = `${header}${"a".repeat(PAGES_HEADER_LINE_LIMIT - header.length)}`;
  assert.equal(headerLineProblem(`/*\n${fits}\n`), null);
  const problem = headerLineProblem(`# comment\n/*\n${fits}b\n`);
  assert.match(problem, TOO_LONG);
  assert.match(problem, LINE_3_TOO_LONG);
});

test("an export with too many inline scripts fails instead of shipping a dropped policy", () => {
  const dir = app();
  const scripts = Array.from(
    { length: 40 },
    (_, index) => `<script>step(${index})</script>`
  ).join("");
  writeFileSync(join(dir, "out/index.html"), `<!doctype html>${scripts}`);
  assert.throws(() => finishExport(dir, {}), TOO_LONG);
  // Nothing is written: out/_headers stays as the build wrote it.
  assert.equal(built(dir), HEADERS);
  const refused = spawnSync(process.execPath, [SCRIPT], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
  });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, TOO_LONG);
});
