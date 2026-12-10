import {
  expect,
  host,
  signInThroughApp,
  test,
  watchPageErrors,
} from "./staging";

/**
 * Read-only journey (#2902): an entitled member opens a meteogram from the
 * dashboard home and gets the meteogram page with its picker. The journey
 * stops at the picker; it does not depend on which model runs are stored, so
 * a quiet model cycle does not fail it.
 */

const METEOGRAM_HEADING = /^meteogram$/iu;
const OPEN_METEOGRAM = /^open meteogram$/iu;
const SHOW = /^show$/iu;
const ERROR_BOUNDARY = /something went wrong/iu;
const METEOGRAM_URL = /\/meteogram\?org=/u;

test.describe("GMS Dashboard meteogram", {
  tag: "@journey-gmsdash-meteogram",
}, () => {
  test("an entitled member opens a meteogram from their organisation", async ({
    page,
    account,
    stagingDomain,
  }) => {
    test.skip(
      !account,
      "STAGING_E2E_EMAIL and STAGING_E2E_PASSWORD are not set"
    );
    if (!account) return;
    const errors = watchPageErrors(page);

    await signInThroughApp(page, account, stagingDomain, "gmsdash", "/signin");

    await page.goto(host(stagingDomain, "gmsdash", "/"));
    await page.getByRole("link", { name: OPEN_METEOGRAM }).first().click();
    await expect(page).toHaveURL(METEOGRAM_URL);
    await expect(
      page.getByRole("heading", { level: 1, name: METEOGRAM_HEADING })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: SHOW })).toBeVisible();
    await expect(page.getByText(ERROR_BOUNDARY)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
