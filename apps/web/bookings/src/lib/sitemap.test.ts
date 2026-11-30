import { describe, expect, it } from "vitest";
import { buildSitemap, businessPaths, PRIVATE_DISALLOW } from "./sitemap";

const SITE = "https://bookings.barrels.gd";
const PRIVATE_URL = /studio|signin|booking\/|token/u;

describe("bookings sitemap", () => {
  it("lists only the home page when no businesses are listed", () => {
    expect(buildSitemap(SITE)).toEqual([
      { url: "https://bookings.barrels.gd/" },
    ]);
  });

  it("lists each listed business's booking page after the home page", () => {
    expect(buildSitemap(SITE, ["babydoll", "island-cuts"])).toEqual([
      { url: "https://bookings.barrels.gd/" },
      { url: "https://bookings.barrels.gd/babydoll" },
      { url: "https://bookings.barrels.gd/island-cuts" },
    ]);
  });

  it("drops duplicates and anything that is not a booking-page slug", () => {
    expect(
      businessPaths([
        "babydoll",
        "babydoll",
        "../studio",
        "Upper",
        "a",
        "x/y",
        "dr--lee",
      ])
    ).toEqual(["/babydoll", "/dr--lee"]);
  });

  it("never lists studio, sign-in or tokenised booking addresses", () => {
    for (const entry of buildSitemap(SITE, ["babydoll"])) {
      expect(entry.url).not.toMatch(PRIVATE_URL);
    }
    expect(PRIVATE_DISALLOW).toEqual(
      expect.arrayContaining(["/studio", "/signin", "/*/booking/"])
    );
  });
});
