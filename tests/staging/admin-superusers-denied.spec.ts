import { expect, host, test, watchPageErrors } from "./staging";

/**
 * Read-only journey (#2902): the superuser page is closed to a signed-out
 * visitor. It shows the staff-only notice and none of the invitation controls.
 * No account is needed, so this journey always runs.
 */

const STAFF_ONLY = /^barrels staff only$/iu;
const INVITE = /invite/iu;

test.describe("Admin console, superusers denied", {
  tag: "@journey-admin-superusers-denied",
}, () => {
  test("a signed-out visitor cannot see the superuser page", async ({
    page,
    stagingDomain,
  }) => {
    const errors = watchPageErrors(page);
    await page.goto(host(stagingDomain, "admin", "/superusers"));
    await expect(
      page.getByRole("heading", { level: 1, name: STAFF_ONLY })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: INVITE })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
