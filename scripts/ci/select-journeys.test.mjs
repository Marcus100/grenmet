import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import { JOURNEYS, plan, selectJourneys } from "./select-journeys.mjs";

const ALL = JOURNEYS.map((journey) => journey.id);

test("a bookings change runs the bookings journeys only", () => {
  assert.deepEqual(selectJourneys(["apps/web/bookings/src/a.ts"]), [
    "bookings",
  ]);
});

test("a salesbus change runs the salesbus spec only", () => {
  assert.deepEqual(selectJourneys(["apps/pwa/salesbus/src/a.ts"]), [
    "salesbus",
  ]);
});

test("a shared web package runs the apps that depend on it", () => {
  const apps = selectJourneys(["packages/ui/src/a.ts"]);
  assert.ok(apps.includes("bookings") && apps.includes("auth"));
  assert.ok(!apps.includes("salesbus"));
});

test("the phone kit runs every phone app", () => {
  assert.deepEqual(selectJourneys(["packages/pwa-kit/src/a.ts"]), [
    "printix",
    "salesbus",
  ]);
});

test("the API and the lockfile run everything", () => {
  assert.deepEqual(selectJourneys(["apps/api/fastapi/src/x.py"]), ALL);
  assert.deepEqual(selectJourneys(["pnpm-lock.yaml"]), ALL);
});

test("docs alone run nothing", () => {
  assert.deepEqual(selectJourneys(["docs/a.md", "README.md"]), []);
});

test("only a pull request is narrowed to @smoke and the touched apps", () => {
  const paths = ["apps/web/bookings/src/a.ts"];
  assert.deepEqual(plan(paths, "pull_request"), {
    apps: ["bookings"],
    smoke: true,
  });
  assert.deepEqual(plan(paths, "workflow_dispatch"), {
    apps: ALL,
    smoke: false,
  });
  assert.deepEqual(plan(paths, "push"), { apps: ALL, smoke: false });
});

test("every listed app has a Playwright suite and a step in e2e.yml", () => {
  const workflow = readFileSync(".github/workflows/e2e.yml", "utf8");
  for (const journey of JOURNEYS) {
    assert.ok(existsSync(`${journey.path}/e2e`), journey.path);
    assert.ok(existsSync(`${journey.path}/playwright.config.ts`), journey.path);
    assert.ok(workflow.includes(`',${journey.id},')`), journey.id);
  }
});
