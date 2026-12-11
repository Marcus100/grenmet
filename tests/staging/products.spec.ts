import { expect, host, test, watchPageErrors } from "./staging";

// Read-only journeys for Barrels Bookings: the public home page renders with no
// errors, and a booking page that does not exist is a real "not found". Paid
// orders and deposits need sign-in and test payments, so they are not covered
// here. The Barrels Events journeys are in events.spec.ts.

const BOOKINGS_HOME = /book any appointment/iu;
const NOT_FOUND = /not found/iu;

test.describe("Barrels Bookings", () => {
  test("the home page renders with no errors", async ({
    page,
    stagingDomain,
  }) => {
    const errors = watchPageErrors(page);
    const response = await page.goto(host(stagingDomain, "bookings"));
    expect(response?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: BOOKINGS_HOME })
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("a booking page that does not exist is a real 404", async ({
    page,
    stagingDomain,
  }) => {
    const response = await page.goto(
      host(stagingDomain, "bookings", "/staging-journey-no-such-studio")
    );
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: NOT_FOUND })
    ).toBeVisible();
  });
});
