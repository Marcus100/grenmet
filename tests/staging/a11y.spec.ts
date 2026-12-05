import AxeBuilder from "@axe-core/playwright";
import { expect, host, test } from "./staging";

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
const EMAIL = /email/iu;
const PASSWORD = /password/iu;
const SIGN_IN = /^sign in$/iu;
const MORE_WAYS = /more ways to sign in/iu;
const WITH_PASSWORD = /sign in with a password/iu;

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
      // The test account signs in by password behind "More ways to sign in".
      await page.getByText(MORE_WAYS).click();
      await page.getByRole("link", { name: WITH_PASSWORD }).click();
      await page.getByLabel(EMAIL).first().fill(account.email);
      await page.getByLabel(PASSWORD).first().fill(account.password);
      await page.getByRole("button", { name: SIGN_IN }).click();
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
