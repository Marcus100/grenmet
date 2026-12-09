import type { Page } from "@playwright/test";
import {
  CONSOLE_ERROR_ALLOWLIST,
  SITES,
  type Site,
  type SitePage,
} from "./sites";
import { expect, host, test } from "./staging";

/**
 * Read-only smoke of the maintained public sites (#2903): GET page loads only,
 * nothing is submitted. Each site loads its home page and one inner page and
 * checks status 200, no console errors and the main heading.
 */
function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (
      message.type() === "error" &&
      !ANALYTICS.test(message.location().url) &&
      !CONSOLE_ERROR_ALLOWLIST.some(({ pattern }) =>
        pattern.test(`${text} ${message.location().url}`)
      )
    ) {
      errors.push(text.slice(0, 200));
    }
  });
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 200)));
  return errors;
}

/**
 * Analytics hosts the sites load (CSP in apps/web/barrels/vercel.json, PostHog
 * and Google Analytics in packages/ui). The production runs abort these so the
 * smoke never counts as a visitor; aborted requests are not console errors.
 */
const ANALYTICS =
  /(?:cloudflareinsights\.com|\/cdn-cgi\/rum|posthog\.com|googletagmanager\.com|google-analytics\.com|analytics\.google\.com|doubleclick\.net)/iu;

async function blockAnalytics(page: Page): Promise<void> {
  await page.route(ANALYTICS, (route) => route.abort());
}

function url(site: Site, stagingDomain: string, path: string): string {
  return site.host.kind === "staging"
    ? host(stagingDomain, site.host.app, path)
    : `${site.host.origin}${path}`;
}

async function check(
  page: Page,
  site: Site,
  stagingDomain: string,
  target: SitePage
): Promise<void> {
  const response = await page.goto(url(site, stagingDomain, target.path));
  expect(response?.status(), target.path).toBe(200);
  if (target.heading) {
    await expect(
      page.getByRole("heading", { level: 1, name: target.heading }).first()
    ).toBeVisible();
  }
  if (target.contentType) {
    expect(response?.headers()["content-type"], target.path).toMatch(
      target.contentType
    );
  }
}

for (const site of SITES) {
  test.describe(`${site.name} smoke`, { tag: "@journey-site-smoke" }, () => {
    test("the home page and one inner page load with no console errors", async ({
      browser,
      page: stagingPage,
      stagingDomain,
    }) => {
      // The Pages sites are production hosts. The configured `page` carries the
      // staging basic-auth credentials and consent cookie (a test.use override
      // of undefined falls back to the config value, so it cannot drop them),
      // so these sites run in a fresh context created without either.
      const fresh =
        site.host.kind === "pages" ? await browser.newContext() : undefined;
      try {
        const page = fresh ? await fresh.newPage() : stagingPage;
        const errors = collectConsoleErrors(page);
        if (fresh) {
          await blockAnalytics(page);
        }
        await check(page, site, stagingDomain, site.home);
        await check(page, site, stagingDomain, site.inner);
        // Errors raised just after load: wait out a short window, stopping early
        // on the first error so the assertion below prints the messages.
        const settledAt = Date.now() + 3000;
        await expect
          .poll(() => errors.length > 0 || Date.now() >= settledAt, {
            timeout: 10_000,
            intervals: [250],
          })
          .toBe(true);
        expect(errors).toEqual([]);
      } finally {
        await fresh?.close();
      }
    });
  });
}
