import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlan, routeOfPage } from "./ui-smoke/plan.mjs";
import { commentBody, problemsOf } from "./ui-smoke/verdict.mjs";

const PASSED = /passed/u;
const FAILED = /failed/u;
const CONSOLE = /console error: x/u;
const UNSUPPORTED = /hr/u;

test("routeOfPage maps page files and skips dynamic ones", () => {
  assert.equal(routeOfPage("src/app/page.tsx"), "/");
  assert.equal(routeOfPage("src/app/(weather)/forecast/page.tsx"), "/forecast");
  assert.equal(routeOfPage("src/app/a/b/page.tsx"), "/a/b");
  assert.equal(routeOfPage("src/app/a/[id]/page.tsx"), null);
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
