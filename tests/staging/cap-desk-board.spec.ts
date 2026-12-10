import {
  expect,
  host,
  signInThroughApp,
  test,
  watchPageErrors,
} from "./staging";

/**
 * Read-only journey (#2902): a staff member signs in to the CAP warning desk
 * and reads the board. Sign-in goes through the desk's own entry, so the desk
 * cookie is set by the real hand-off. Nothing is created or changed.
 */

const BOARD_HEADING = /^warning board$/iu;
const ERROR_BOUNDARY = /something went wrong/iu;
const CAP_HOST_URL = /^https:\/\/cap\./u;

test.describe("CAP warning desk", { tag: "@journey-cap-desk-board" }, () => {
  test("a staff member signs in and reads the warning board", async ({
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

    await signInThroughApp(page, account, stagingDomain, "cap", "/desk");

    const response = await page.goto(host(stagingDomain, "cap", "/desk"));
    expect(response?.status()).toBeLessThan(400);
    await expect(page).toHaveURL(CAP_HOST_URL);
    await expect(
      page.getByRole("heading", { level: 1, name: BOARD_HEADING })
    ).toBeVisible();
    await expect(page.getByText(ERROR_BOUNDARY)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
