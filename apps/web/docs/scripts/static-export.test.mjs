// Guards the static export: the API origin rule, and a source tree with no
// server-only code (route handlers, server actions, cookies, sign-in, runtime env).

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  apiBaseUrl,
  PRODUCTION_API_URL,
  STAGING_API_URL,
} from "./static-export.mjs";

const SOURCE_FILE = /\.(?:ts|tsx|mdx)$/u;
const ROUTE_FILE = /\/route\.tsx?$/u;
const FORCE_STATIC = /force-static/u;
const TEST_FILE = /\.test\.tsx?$/u;
const OUTPUT_LINK = /output: "export"/u;
const STANDALONE = /standalone/u;
const HEADERS_FUNCTION = /headers\s*\(/u;
const OUTPUT_TRACING = /outputFileTracing/u;
const SERVER_ACTION = /["']use server["']/u;
const NEXT_HEADERS_IMPORT = /from ["']next\/headers["']/u;
const SERVER_ONLY_IMPORT = /from ["']server-only["']/u;
const COOKIES_CALL = /\bcookies\(\)/u;
const AUTH_PACKAGE = /@barrelsgd\/auth/u;
const RUNTIME_ENV_SCRIPT = /runtime-env\.js/u;
const AUTH_PATH = /\/auth\//u;
const FEEDBACK_ROUTE = /\/api\/feedback/u;
const PROCESS_ENV = /process\.env/u;
const SENTRY_DSN_READ = /process\.env\.NEXT_PUBLIC_SENTRY_DSN/u;
const FEEDBACK_API_CALL = /apiUrl: env\.NEXT_PUBLIC_API_URL/u;
const LOCAL_FETCH = /fetch\("\/api/u;
const FORWARD_REF = /forwardRef/u;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const FORBIDDEN_IN_SOURCE = [
  SERVER_ACTION,
  NEXT_HEADERS_IMPORT,
  SERVER_ONLY_IMPORT,
  COOKIES_CALL,
  AUTH_PACKAGE,
  RUNTIME_ENV_SCRIPT,
  AUTH_PATH,
  FEEDBACK_ROUTE,
];

function files(dir, pattern) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return files(full, pattern);
    return pattern.test(full) ? [full] : [];
  });
}

const sourceFiles = files(path.join(root, "src"), SOURCE_FILE);
const appFiles = sourceFiles.filter((file) => !TEST_FILE.test(file));
const read = (file) => readFileSync(file, "utf8");
const rel = (file) => path.relative(root, file).replaceAll("\\", "/");

test("the Cloudflare production branch builds against the production API", () => {
  assert.equal(apiBaseUrl({ CF_PAGES_BRANCH: "main" }), PRODUCTION_API_URL);
  assert.equal(PRODUCTION_API_URL, "https://api.barrels.gd");
});

test("every other build (previews, local) builds against the staging API", () => {
  assert.equal(apiBaseUrl({ CF_PAGES_BRANCH: "dev" }), STAGING_API_URL);
  assert.equal(apiBaseUrl({ CF_PAGES_BRANCH: "feature/x" }), STAGING_API_URL);
  assert.equal(apiBaseUrl({}), STAGING_API_URL);
  assert.equal(STAGING_API_URL, "https://api.staging.barrels.gd");
});

test("an explicit NEXT_PUBLIC_API_URL wins, without a trailing slash", () => {
  assert.equal(
    apiBaseUrl({
      CF_PAGES_BRANCH: "main",
      NEXT_PUBLIC_API_URL: "http://localhost:8000/",
    }),
    "http://localhost:8000"
  );
  assert.equal(apiBaseUrl({ NEXT_PUBLIC_API_URL: "  " }), STAGING_API_URL);
});

test("next.config is a static export with no server output or headers()", () => {
  const config = read(path.join(root, "next.config.ts"));
  assert.match(config, OUTPUT_LINK);
  assert.doesNotMatch(config, STANDALONE);
  assert.doesNotMatch(config, HEADERS_FUNCTION);
  assert.doesNotMatch(config, OUTPUT_TRACING);
});

test("no route handlers remain except the prerendered llms.txt", () => {
  const routes = files(path.join(root, "src", "app"), ROUTE_FILE).map(rel);
  assert.deepEqual(routes, ["src/app/llms.txt/route.ts"]);
  assert.match(
    read(path.join(root, "src/app/llms.txt/route.ts")),
    FORCE_STATIC
  );
});

test("no API, sign-in or runtime-env route directories remain", () => {
  for (const dir of ["api", "auth", "runtime-env.js"]) {
    assert.equal(existsSync(path.join(root, "src/app", dir)), false, dir);
  }
  assert.equal(existsSync(path.join(root, "instrumentation.ts")), false);
});

test("no server actions, cookies, headers() or server-only code in the source", () => {
  for (const file of appFiles) {
    const text = read(file);
    for (const pattern of FORBIDDEN_IN_SOURCE) {
      assert.doesNotMatch(text, pattern, `${rel(file)} matches ${pattern}`);
    }
  }
});

test("only the env module and client Sentry read process.env in app code", () => {
  for (const file of appFiles) {
    const name = rel(file);
    if (name === "src/lib/env.ts") continue;
    assert.doesNotMatch(read(file), PROCESS_ENV, name);
  }
  assert.match(
    read(path.join(root, "instrumentation-client.ts")),
    SENTRY_DSN_READ
  );
});

test("the feedback form posts from the browser to the build-time API origin", () => {
  const feedback = read(path.join(root, "src/components/Feedback.tsx"));
  assert.match(feedback, FEEDBACK_API_CALL);
  assert.doesNotMatch(feedback, LOCAL_FETCH);
  assert.doesNotMatch(feedback, FORWARD_REF);
});
