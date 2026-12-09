import { defineConfig, devices } from "@playwright/test";
import { accountPool, declinedConsent } from "../../../tests/kit";

const ORIGIN = "http://localhost:3000";

// E2E_WEB_SERVER=start serves the production build (`next build` first), which
// is what the "Browser journeys" workflow does; the default stays `pnpm dev`.
const production = process.env.E2E_WEB_SERVER === "start";

export default defineConfig({
  testDir: "./e2e",
  // One seeded account per worker (tests/kit): never more workers than accounts.
  workers: accountPool(process.env).length,
  // The first request to a cold Next dev server compiles the page.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  ...(process.env.CI && {
    reporter: [["list"], ["html", { open: "never" }]],
  }),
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
    // The privacy prompt (#2703) has its own tests. These journeys start with
    // the choice already made (the local key of packages/ui/src/lib/consent.ts),
    // so the prompt never sits over a control they use.
    storageState: { cookies: [], origins: [declinedConsent(ORIGIN)] },
    trace: process.env.CI ? "on-first-retry" : "off",
  },
  webServer: {
    command: production ? "pnpm start" : "pnpm dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // The signed-in home is the account app (ADR-0057). Point it at a stub host the
    // tests intercept, so sign-in can prove where it sends the person.
    env: {
      ACCOUNT_APP_URL: "http://account.e2e.test",
      // The redirect only happens while account sign-in is configured (#2307).
      ACCOUNT_SSO_ENABLED: "true",
      // A plain allowed return host for the returnTo journey (no app handoff).
      AUTH_ALLOWED_RETURN_HOSTS: "return.e2e.test",
    },
  },
  projects: [
    // Signs each worker's account in through the API once (tests/kit).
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
