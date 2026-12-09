import AxeBuilder from "@axe-core/playwright";
import { expect, host, signInWithPassword, test } from "./staging";

/**
 * Automated WCAG 2.1 A/AA checks (axe-core) on the pages the public and staff
 * reach first. Automation finds roughly a third of WCAG issues; it does not
 * replace a manual keyboard and screen-reader pass.
 */
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const PAGES = [
  ["weather homepage", "weather", "/"],
  ["weather alerts", "weather", "/alerts"],
  ["issued forecasts", "weather", "/weather/issued"],
  ["sign-in", "auth", "/"],
] as const;

for (const [name, app, path] of PAGES) {
  test(`${name} has no WCAG 2.1 A/AA violations axe can find`, async ({
    page,
    stagingDomain,
  }) => {
    await page.goto(host(stagingDomain, app, path));
    await page.waitForLoadState("networkidle");
    const results = await new AxeBuilder({ page })
      .withTags(WCAG_TAGS)
      .analyze();
    const summary = results.violations.map(
      (violation) =>
        `${violation.id} (${violation.impact}): ${violation.help}, ${violation.nodes.length} element(s), e.g. ${violation.nodes[0]?.target.join(" ")}`
    );
    expect(summary).toEqual([]);
  });
}

/**
 * The GMS/GAA and Barrels sites a signed-out visitor can open (#2904), in both
 * themes. Read-only: public pages only. The staff portal, the cap desk, the
 * gmsdash data pages and the admin console sit behind sign-in, so they are not
 * here; they need the throwaway journeys stack, not staging.
 *
 * Only serious and critical findings fail. Moderate and minor ones are
 * attached to the test as annotations so they stay visible without turning a
 * staging deploy red.
 */
const BLOCKING_IMPACTS = new Set(["serious", "critical"]);
const SITE_PAGES = [
  ["cap home", "cap", "/"],
  ["cap history", "cap", "/history"],
  ["cap feeds", "cap", "/feeds"],
  ["cap about", "cap", "/about"],
  ["gmsdash home", "gmsdash", "/"],
  ["gmsdash sign-in", "gmsdash", "/signin?sign_in=expired"],
  ["admin sign-in", "admin", "/signin?sign_in=expired"],
  ["docs home", "docs", "/"],
  ["signal home", "signal", "/"],
  ["signal about", "signal", "/about"],
  ["mbia home", "mbia", "/"],
  ["mbia contact", "mbia", "/contact"],
  ["mbia privacy", "mbia", "/privacy"],
] as const;
const ACCESS_HOST = /cloudflareaccess\.com/u;

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`maintained sites (${colorScheme})`, () => {
    for (const [name, app, path] of SITE_PAGES) {
      test(`${name} has no serious or critical axe violations`, async ({
        page,
        stagingDomain,
      }, testInfo) => {
        await page.emulateMedia({ colorScheme });
        await page.goto(host(stagingDomain, app, path));
        test.skip(
          ACCESS_HOST.test(page.url()),
          `${app} is behind Cloudflare Access here`
        );
        await page.waitForLoadState("networkidle");
        const results = await new AxeBuilder({ page })
          .withTags(WCAG_TAGS)
          .analyze();
        const describe = (violation: (typeof results.violations)[number]) =>
          `${violation.id} (${violation.impact}): ${violation.help}, ${violation.nodes.length} element(s), e.g. ${violation.nodes[0]?.target.join(" ")}`;
        for (const violation of results.violations) {
          if (!BLOCKING_IMPACTS.has(violation.impact ?? "")) {
            testInfo.annotations.push({
              type: "axe-minor",
              description: describe(violation),
            });
          }
        }
        expect(
          results.violations
            .filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""))
            .map(describe)
        ).toEqual([]);
      });
    }
  });
}

/**
 * Signed-in account pages (#2633), in both themes. They need the staging test
 * account and skip, with a reason, until STAGING_E2E_EMAIL and
 * STAGING_E2E_PASSWORD are set.
 */
const ACCOUNT_PAGES = [
  ["account home", "/"],
  ["account apps", "/apps"],
  ["account tickets", "/tickets"],
] as const;
const ACCOUNT_HOST = /account\./u;

test.describe("signed-in account pages", () => {
  test.describe.configure({ mode: "serial" });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`account pages have no WCAG 2.1 A/AA violations axe can find (${colorScheme})`, async ({
      page,
      account,
      stagingDomain,
    }) => {
      test.skip(
        !account,
        "STAGING_E2E_EMAIL and STAGING_E2E_PASSWORD are not set"
      );
      if (!account) return;
      await page.emulateMedia({ colorScheme });
      await page.goto(host(stagingDomain, "account"));
      await signInWithPassword(page, account);
      await expect(page).toHaveURL(ACCOUNT_HOST, { timeout: 30_000 });

      for (const [name, path] of ACCOUNT_PAGES) {
        await page.goto(host(stagingDomain, "account", path));
        await page.waitForLoadState("networkidle");
        const results = await new AxeBuilder({ page })
          .withTags(WCAG_TAGS)
          .analyze();
        const summary = results.violations.map(
          (violation) =>
            `${violation.id} (${violation.impact}): ${violation.help}, ${violation.nodes.length} element(s), e.g. ${violation.nodes[0]?.target.join(" ")}`
        );
        expect(summary, name).toEqual([]);
      }
    });
  }
});
