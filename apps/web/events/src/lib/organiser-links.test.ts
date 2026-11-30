import { describe, expect, it } from "vitest";
import type { OrganiserLinks } from "@/domain/types";
import { organiserLinks, safeWebsite } from "./organiser-links";

const NONE: OrganiserLinks = {
  website: null,
  email: null,
  phone: null,
  whatsapp: null,
  instagram: null,
  facebook: null,
  tiktok: null,
};

const ALL: OrganiserLinks = {
  website: "https://www.crew.gd/about",
  email: "hello@crew.gd",
  phone: "+14734401234",
  whatsapp: "14734405678",
  instagram: "crew.gd",
  facebook: "crew.events",
  tiktok: "crew_gd",
};

describe("organiserLinks", () => {
  it("builds every link from the stored forms, in display order", () => {
    expect(organiserLinks(ALL)).toEqual([
      {
        kind: "website",
        href: "https://www.crew.gd/about",
        label: "Website crew.gd",
        external: true,
      },
      {
        kind: "email",
        href: "mailto:hello@crew.gd",
        label: "Email hello@crew.gd",
        external: false,
      },
      {
        kind: "phone",
        href: "tel:+14734401234",
        label: "Call +14734401234",
        external: false,
      },
      {
        kind: "whatsapp",
        href: "https://wa.me/14734405678",
        label: "WhatsApp",
        external: true,
      },
      {
        kind: "instagram",
        href: "https://www.instagram.com/crew.gd",
        label: "Instagram @crew.gd",
        external: true,
      },
      {
        kind: "facebook",
        href: "https://www.facebook.com/crew.events",
        label: "Facebook crew.events",
        external: true,
      },
      {
        kind: "tiktok",
        href: "https://www.tiktok.com/@crew_gd",
        label: "TikTok @crew_gd",
        external: true,
      },
    ]);
  });

  it("links a numeric Facebook id through profile.php", () => {
    expect(organiserLinks({ ...NONE, facebook: "100012345678" })[0]?.href).toBe(
      "https://www.facebook.com/profile.php?id=100012345678"
    );
  });

  it("is empty when nothing is set", () => {
    expect(organiserLinks(NONE)).toEqual([]);
    expect(organiserLinks(undefined)).toEqual([]);
  });

  it("drops values that do not fit the stored form", () => {
    expect(
      organiserLinks({
        website: "javascript:alert(1)",
        email: "not an email",
        phone: "473 440 1234",
        whatsapp: "wa.me/1473",
        instagram: "evil.example/x",
        facebook: "a b",
        tiktok: "@x",
      })
    ).toEqual([]);
  });

  it("encodes the email so it cannot add mail headers", () => {
    const [link] = organiserLinks({ ...NONE, email: "a?cc=b@crew.gd" });
    expect(link?.href).toBe("mailto:a%3Fcc%3Db@crew.gd");
  });
});

describe("safeWebsite", () => {
  it.each([
    "javascript:alert(1)",
    "http://crew.gd",
    "data:text/html,hi",
    "https://user:pw@crew.gd",
    "not a url",
  ])("refuses %s", (value) => {
    expect(safeWebsite(value)).toBeNull();
  });

  it("keeps an https address", () => {
    expect(safeWebsite("https://crew.gd")).toBe("https://crew.gd/");
  });
});
