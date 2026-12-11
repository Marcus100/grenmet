import { expect, host, test, watchPageErrors } from "./staging";

/**
 * Read-only journey (#2902): the admin console's permission denial. A signed-out
 * visitor sees "Barrels staff only" on the console overview, not the overview
 * itself. No account is needed, so this journey always runs.
 */

const STAFF_ONLY = /^barrels staff only$/iu;
const OVERVIEW = /^overview$/iu;

test.describe("Admin console, signed out", {
  tag: "@journey-admin-staff-only",
}, () => {
  test("a signed-out visitor sees the staff-only notice, not the overview", async ({
    page,
    stagingDomain,
  }) => {
    const errors = watchPageErrors(page);
    await page.goto(host(stagingDomain, "admin", "/"));
    await expect(
      page.getByRole("heading", { level: 1, name: STAFF_ONLY })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: OVERVIEW })
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
