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
      !CONSOLE_ERROR_ALLOWLIST.some(({ pattern }) => pattern.test(text))
    ) {
      errors.push(text.slice(0, 200));
    }
  });
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 200)));
  return errors;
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
      page,
      stagingDomain,
    }) => {
      const errors = collectConsoleErrors(page);
      await check(page, site, stagingDomain, site.home);
      await check(page, site, stagingDomain, site.inner);
      expect(errors).toEqual([]);
    });
  });
}
