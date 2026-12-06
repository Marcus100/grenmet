// Playwright config for the UI smoke. One app per run: UI_SMOKE_APP and
// UI_SMOKE_PORT name it, and Playwright serves its production build with the
// app's own `start` script, as the "Browser journeys" workflow does.
import { defineConfig, devices } from "@playwright/test";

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
  use: { baseURL },
  webServer: remote
    ? undefined
    : {
        command: `pnpm --filter @barrelsgd/web-${app} start`,
        url: baseURL,
        reuseExistingServer: false,
        timeout: 180_000,
      },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
