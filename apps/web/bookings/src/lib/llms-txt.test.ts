import type { BookingPublicBusiness } from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import { buildLlmsText } from "./llms-txt";

const SITE = "https://bookings.barrels.gd";

function business(
  overrides: Partial<BookingPublicBusiness>
): BookingPublicBusiness {
  return {
    slug: "babydoll",
    name: "Babydoll Beauty Bar",
    category: "Hair",
    short_description: "Braids, wigs and nails.",
    city: "St. George's",
    brand_color: null,
    logo_url: null,
    cover_url: null,
    business_type: null,
    ...overrides,
  } as BookingPublicBusiness;
}

describe("bookings llms.txt", () => {
  it("starts with the llmstxt.org title and summary", () => {
    const text = buildLlmsText(SITE, []);
    expect(text.startsWith("# Barrels Bookings\n\n> ")).toBe(true);
    expect(text).toContain(`(${SITE}/)`);
  });

  it("links each listed business to its booking page with its public facts", () => {
    const text = buildLlmsText(SITE, [business({})]);
    expect(text).toContain(
      "- [Babydoll Beauty Bar](https://bookings.barrels.gd/babydoll): Hair, St. George's. Braids, wigs and nails."
    );
  });

  it("keeps each business on one line and out of Markdown link syntax", () => {
    const text = buildLlmsText(SITE, [
      business({
        name: "Evil](https://x.example) [",
        short_description: "one\n\n# two",
      }),
    ]);
    expect(text).not.toContain("](https://x.example");
    expect(text).not.toContain("\n# two");
    expect(text).toContain(
      "- [Evil(https://x.example)](https://bookings.barrels.gd/babydoll)"
    );
  });

  it("strips autolinks, code, emphasis and escapes from business text", () => {
    const text = buildLlmsText(SITE, [
      business({
        name: "Shop\\",
        short_description: "<https://x.example> `run` *now* _ok_",
      }),
    ]);
    expect(text).toContain(
      "- [Shop](https://bookings.barrels.gd/babydoll): Hair, St. George's. https://x.example run now ok"
    );
  });

  it("skips a business whose slug is not a booking page, and one with no name", () => {
    const text = buildLlmsText(SITE, [
      business({ slug: "../studio" }),
      business({ slug: "blank", name: "  " }),
    ]);
    expect(text).not.toContain("/studio");
    expect(text).not.toContain("../");
    expect(text).not.toContain("/blank");
    expect(text).toContain("No businesses are listed yet.");
  });

  it("says the list could not be read instead of claiming there are none", () => {
    const text = buildLlmsText(SITE, null);
    expect(text).toContain("could not be read");
    expect(text).not.toContain("No businesses are listed yet.");
  });

  it("shows a business with no category, city or description as a bare link", () => {
    const text = buildLlmsText(SITE, [
      business({ category: null, city: null, short_description: null }),
    ]);
    expect(text).toContain(
      "- [Babydoll Beauty Bar](https://bookings.barrels.gd/babydoll)\n"
    );
  });
});
