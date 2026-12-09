import { defineConfig, devices } from "@playwright/test";
import { declinedConsent } from "../../../tests/kit";
import { ORIGIN } from "./e2e/eregister-accounts";

// Smoke tests for the staff admin app. Start it first (pnpm dev:web:gaa-admin) or
// let Playwright start it; an already running server on :3001 is reused.
// E2E_WEB_SERVER=start serves the production build (`next build` first), which
// is what the "Browser journeys" workflow does; the default stays `pnpm dev`.
const production = process.env.E2E_WEB_SERVER === "start";

export default defineConfig({
  testDir: "./e2e",
  ...(process.env.CI && {
    reporter: [["list"], ["html", { open: "never" }]],
  }),
  // The first request to a cold Next dev server compiles the page.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  // Flake policy (ADR-0081 step 7, docs/testing.md "Flaky tests"): CI retries
  // twice and keeps a trace of the first retry; a test that passes only after a
  // retry fails the run (failOnFlakyTests) and gets an issue. Quarantined tests are skipped in CI.
  retries: process.env.CI ? 2 : 0,
  // A run where a test passed only after a retry fails: the retry keeps the
  // trace, it must not hide an intermittent real failure.
  failOnFlakyTests: Boolean(process.env.CI),
  // Only the full tag form skips a test (check-browser-tests.mjs enforces it).
  grepInvert: process.env.CI
    ? /(?<=^|\s)@quarantine-issue-\d+-until-\d{4}-\d{2}-\d{2}(?=\s|$)/u
    : undefined,
  // A committed .only must fail the CI run, not skip the other tests.
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: ORIGIN,
    // The privacy prompt (#2703) has its own tests: start with the choice made.
    storageState: { cookies: [], origins: [declinedConsent(ORIGIN)] },
    trace: process.env.CI ? "on-first-retry" : "off",
  },
  webServer: {
    command: production ? "pnpm start" : "pnpm dev",
    // Not "/": an unauthenticated visit redirects through the auth app, which
    // Playwright would follow and then wrongly decide the server is down.
    url: "http://localhost:3001/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  // The signed-in journeys use several accounts, share state and withdraw earlier
  // attempts' warnings, so one worker runs them in turn.
  workers: 1,
  projects: [
    // Signs the signed-in journeys' accounts (HR, eRegister and CAP) in through the API once (tests/kit).
    { name: "setup", testMatch: /.*\.setup\.ts/u },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: [/.*\.setup\.ts/u, /.*\.signed-in\.spec\.ts/u],
    },
    // Journeys that start signed in, from the setup project's storage state.
    {
      name: "signed-in",
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
      testMatch: /.*\.signed-in\.spec\.ts/u,
    },
  ],
});
