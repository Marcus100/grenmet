import { EVENTS_ACCESS_USE } from "./access-headers";
import { brokenImages, expect, host, test, watchPageErrors } from "./staging";

// Read-only journeys for Barrels Events: the public pages render with no page
// errors, and a missing page is a clear "not found" that search engines are told
// not to index. Paid orders need sign-in and test payments, so they are not
// covered here.
//
// The Events site sits behind Cloudflare Access, so this file alone carries the
// service token (access-headers.ts). Its options are set at file level, where
// Playwright allows trace and screenshot settings, and record no trace, screenshot
// or video, so the token never reaches an artifact.

test.use(EVENTS_ACCESS_USE);

const EVENTS_HOME = /find your people/iu;
const WHATS_ON = /what.s on/iu;
const NOT_FOUND = /not found/iu;
const NOINDEX = /noindex/iu;

test.describe("Barrels Events", () => {
  test("the home and listing pages render with no errors or broken pictures", async ({
    page,
    stagingDomain,
  }) => {
    const errors = watchPageErrors(page);
    for (const [path, heading] of [
      ["/", EVENTS_HOME],
      ["/events", WHATS_ON],
    ] as const) {
      const response = await page.goto(host(stagingDomain, "events", path));
      expect(response?.status(), path).toBe(200);
      await expect(
        page.getByRole("heading", { level: 1, name: heading })
      ).toBeVisible();
    }
    await page.waitForLoadState("networkidle");
    expect(await brokenImages(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a missing event is a real 404 that says so and is not indexed", async ({
    page,
    stagingDomain,
  }) => {
    const response = await page.goto(
      host(stagingDomain, "events", "/events/staging-journey-no-such-event")
    );
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: NOT_FOUND })
    ).toBeVisible();
    await expect(page.locator('head meta[name="robots"]')).toHaveAttribute(
      "content",
      NOINDEX
    );
  });
});
