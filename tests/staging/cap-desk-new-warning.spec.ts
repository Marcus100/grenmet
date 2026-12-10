import {
  expect,
  host,
  signInThroughApp,
  test,
  watchPageErrors,
} from "./staging";

/**
 * Read-only journey (#2902): a staff member with create rights opens the new
 * warning editor from the desk. The editor is only opened, not saved, so no
 * draft is written to staging.
 */

const NEW_WARNING_HEADING = /^new warning$/iu;
const BACK_TO_BOARD = /^back to the board$/iu;
const ERROR_BOUNDARY = /something went wrong/iu;
const NEW_WARNING_URL = /\/desk\/new$/u;

test.describe("CAP new warning", {
  tag: "@journey-cap-desk-new-warning",
}, () => {
  test("a forecaster opens the new warning editor from the board", async ({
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

    await page.goto(host(stagingDomain, "cap", "/desk"));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // The board's own "New warning" entry opens the editor.
    await page.getByRole("link", { name: NEW_WARNING_HEADING }).first().click();
    await expect(page).toHaveURL(NEW_WARNING_URL);
    await expect(
      page.getByRole("heading", { level: 1, name: NEW_WARNING_HEADING })
    ).toBeVisible();
    await expect(page.getByRole("link", { name: BACK_TO_BOARD })).toBeVisible();
    await expect(page.getByText(ERROR_BOUNDARY)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
