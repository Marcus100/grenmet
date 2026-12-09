import { defineConfig, devices } from "@playwright/test";

// E2E_WEB_SERVER=start serves the production build (`next build` first), which
// is what the "Browser journeys" workflow does; the default stays `pnpm dev`.
const production = process.env.E2E_WEB_SERVER === "start";

export default defineConfig({
  testDir: "./e2e",
  // The first request to a cold Next dev server compiles the page.
  timeout: 120_000,
  expect: { timeout: 15_000 },
  ...(process.env.CI && {
    reporter: [["list"], ["html", { open: "never" }]],
  }),
  // A committed .only must fail the CI run, not skip the other tests.
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: "http://localhost:3000",
    // The privacy prompt (#2703) has its own tests. These journeys start with
    // the choice already made (the local key of packages/ui/src/lib/consent.ts),
    // so the prompt never sits over a control they use.
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://localhost:3000",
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
    trace: process.env.CI ? "retain-on-failure" : "off",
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
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
