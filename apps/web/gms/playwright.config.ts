import { defineConfig, devices } from "@playwright/test";

// Smoke tests for the public weather site. Start it first (pnpm dev:web:gms) or
// let Playwright start it; an already running server on :3003 is reused.
// E2E_WEB_SERVER=start serves the production build (`next build` first), which
// is what the "Browser journeys" workflow does; the default stays `pnpm dev`.
const production = process.env.E2E_WEB_SERVER === "start";

export default defineConfig({
  testDir: "./e2e",
  ...(process.env.CI && {
    reporter: [["list"], ["html", { open: "never" }]],
  }),
  // The first request to a cold Next dev server compiles the page (~50 s).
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
    baseURL: "http://localhost:3003",
    // The privacy prompt (#2703) has its own tests. These journeys start with
    // the choice already made (the local key of packages/ui/src/lib/consent.ts),
    // so the prompt never sits over a control they use.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://localhost:3003",
          localStorage: [
            {
              name: "barrels-analytics-consent-v1",
              value: JSON.stringify({
                value: "declined",
                expires: Date.now() + 24 * 60 * 60 * 1000,
              }),
            },
          ],
        },
      ],
    },
    trace: process.env.CI ? "on-first-retry" : "off",
  },
  webServer: {
    command: production ? "pnpm start" : "pnpm dev",
    url: "http://localhost:3003",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
