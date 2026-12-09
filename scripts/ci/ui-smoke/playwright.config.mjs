// Playwright config for the UI smoke. One app per run: UI_SMOKE_APP and
// UI_SMOKE_PORT name it, and Playwright serves its production build with the
// app's own `start` script, as the "Browser journeys" workflow does. The auth
// app runs beside it so sign-in redirects land (#2946).
import { defineConfig, devices } from "@playwright/test";
import { smokeServers } from "./plan.mjs";

const app = process.env.UI_SMOKE_APP ?? "";
const port = process.env.UI_SMOKE_PORT ?? "3000";
// UI_SMOKE_BASE_URL points the smoke at an already deployed site (a Cloudflare
// Pages preview, #2760): nothing is started locally.
const remote = process.env.UI_SMOKE_BASE_URL;
const baseURL = remote ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: ".",
  testMatch: "ui-smoke.spec.mjs",
  outputDir: "../../../ui-smoke-out/traces",
  reporter: [["list"]],
  timeout: 90_000,
  workers: 1,
  // Flake policy (ADR-0081 step 7, docs/testing.md "Flaky tests").
  retries: process.env.CI ? 2 : 0,
  // A run where a test passed only after a retry fails: the retry keeps the
  // trace, it must not hide an intermittent real failure.
  failOnFlakyTests: Boolean(process.env.CI),
  // Only the full tag form skips a test (check-browser-tests.mjs enforces it).
  grepInvert: process.env.CI
    ? /(?<=^|\s)@quarantine-issue-\d+-until-\d{4}-\d{2}-\d{2}(?=\s|$)/u
    : undefined,
  use: { baseURL, trace: process.env.CI ? "on-first-retry" : "off" },
  webServer: remote ? undefined : smokeServers(app),
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
