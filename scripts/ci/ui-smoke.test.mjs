import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlan, routeOfPage, smokeServers } from "./ui-smoke/plan.mjs";
import {
  commentBody,
  isBenignConsoleError,
  problemsOf,
  redirectedToSignIn,
} from "./ui-smoke/verdict.mjs";

const NO_COVERED = /no covered app changed/u;
const PASSED_RE = /passed/u;
const NOT_CHECKED = /NOT checked/u;
const NOT_RENDERED = /Not rendered/u;
const PASSED = PASSED_RE;
const FAILED = /failed/u;
const CONSOLE = /console error: x/u;
const UNSUPPORTED = /hr/u;

test("routeOfPage maps page files and skips dynamic ones", () => {
  assert.equal(routeOfPage("src/app/page.tsx"), "/");
  assert.equal(routeOfPage("src/app/(weather)/forecast/page.tsx"), "/forecast");
  assert.equal(routeOfPage("src/app/a/b/page.tsx"), "/a/b");
  assert.equal(routeOfPage("src/app/a/[id]/page.tsx"), null);
  assert.equal(routeOfPage("src/app/a/(.)photo/page.tsx"), null);
  assert.equal(routeOfPage("src/app/a/(..)photo/page.tsx"), null);
  assert.equal(routeOfPage("src/app/@modal/x/page.tsx"), null);
  assert.equal(routeOfPage("src/app/a/layout.tsx"), null);
  assert.equal(routeOfPage("src/components/page.tsx"), null);
});

test("buildPlan groups by app, always adds / and lists unsupported apps", () => {
  const plan = buildPlan([
    "apps/web/gms/src/app/(weather)/marine/page.tsx",
    "apps/web/gms/src/app/[slug]/page.tsx",
    "apps/web/gms/src/lib/x.ts",
    "apps/web/hr/src/app/page.tsx",
    "apps/api/fastapi/src/main.py",
  ]);
  assert.deepEqual(plan.apps, [
    { app: "gms", port: 3003, routes: ["/", "/marine"] },
  ]);
  assert.deepEqual(plan.unsupported, ["hr"]);
  assert.deepEqual(buildPlan(["README.md"]), { apps: [], unsupported: [] });
});

test("problemsOf flags status, errors and layout shift", () => {
  const clean = {
    status: 200,
    pageErrors: [],
    consoleErrors: [],
    layoutShift: 0.1,
  };
  assert.deepEqual(problemsOf(clean), []);
  assert.equal(problemsOf({ ...clean, status: 404 }).length, 1);
  assert.equal(problemsOf({ ...clean, status: undefined }).length, 1);
  assert.equal(problemsOf({ ...clean, pageErrors: ["boom"] }).length, 1);
  assert.equal(problemsOf({ ...clean, consoleErrors: ["x"] }).length, 1);
  assert.equal(problemsOf({ ...clean, layoutShift: 0.11 }).length, 1);
});

test("commentBody reports pass, fail and missing results", () => {
  const plan = {
    apps: [{ app: "gms", port: 3003, routes: ["/"] }],
    unsupported: ["hr"],
  };
  const ok = [{ app: "gms", route: "/", variant: "390px light", problems: [] }];
  assert.match(commentBody({ plan, results: ok, runUrl: "u" }), PASSED);
  const bad = [{ ...ok[0], problems: ["console error: x"] }];
  const body = commentBody({ plan, results: bad, runUrl: "u" });
  assert.match(body, FAILED);
  assert.match(body, CONSOLE);
  assert.match(body, UNSUPPORTED);
  assert.match(commentBody({ plan, results: [], runUrl: "u" }), FAILED);
  assert.match(
    commentBody({ plan, results: ok, runUrl: "u", setupFailed: true }),
    FAILED
  );
});

test("benign network console errors are ignored, others fail", () => {
  const base = { status: 200, pageErrors: [], layoutShift: 0 };
  const net =
    "Failed to load resource: the server responded with a status of 404 ()";
  assert.equal(isBenignConsoleError(net), true);
  assert.deepEqual(problemsOf({ ...base, consoleErrors: [net] }), []);
  assert.equal(
    problemsOf({ ...base, consoleErrors: ["Uncaught TypeError"] }).length,
    1
  );
  assert.equal(
    problemsOf({ ...base, consoleErrors: [], pageErrors: ["x"] }).length,
    1
  );
});

test("a redirect to sign-in is detected", () => {
  assert.equal(redirectedToSignIn("/account", "/sign-in"), true);
  assert.equal(redirectedToSignIn("/sign-in", "/sign-in"), false);
  assert.equal(redirectedToSignIn("/", "/"), false);
});

test("the comment never reads as passed for uncovered or unrendered pages", () => {
  const only = { apps: [], unsupported: ["hr"] };
  const body = commentBody({ plan: only, results: [], runUrl: "u" });
  assert.match(body, NO_COVERED);
  assert.doesNotMatch(body, PASSED_RE);
  assert.match(body, NOT_CHECKED);
  const plan = {
    apps: [{ app: "gms", port: 3003, routes: ["/"] }],
    unsupported: [],
  };
  const redirected = [
    { app: "gms", route: "/", variant: "v", problems: [], redirected: true },
  ];
  assert.match(
    commentBody({ plan, results: redirected, runUrl: "u" }),
    NOT_RENDERED
  );
});

test("the comment escapes backticks and stays bounded", () => {
  const plan = {
    apps: [{ app: "gms", port: 3003, routes: ["/a`b"] }],
    unsupported: [],
  };
  const results = Array.from({ length: 500 }, () => ({
    app: "gms",
    route: "/a`b",
    variant: "v",
    problems: [`console error: ${"x`".repeat(5000)}`],
  }));
  const body = commentBody({ plan, results, runUrl: "u" });
  assert.ok(body.length < 30_000);
  assert.ok(!body.includes("a`b"));
});

test("every app's smoke also starts auth, so sign-in redirects land (#2946)", () => {
  const urls = (app) => smokeServers(app).map((s) => s.url);
  assert.deepEqual(urls("gaa-admin"), [
    "http://localhost:3000",
    "http://localhost:3001",
  ]);
  assert.deepEqual(urls("auth"), ["http://localhost:3000"]);
  assert.equal(
    smokeServers("cap")[1].command,
    "pnpm --filter @barrelsgd/web-cap start"
  );
  assert.throws(() => smokeServers("hr"));
});
