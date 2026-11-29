import { describe, expect, it } from "vitest";
import type { Group, PublicEvent } from "@/domain/types";
import { buildLlmsText } from "./llms-txt";
import { buildSitemap } from "./sitemap";

const SITE = "https://events.barrels.gd";
const PRIVATE_PATH = /\/(dash|me|messages|sign-in|welcome)\b/u;

const event = {
  slug: "sunset-fete",
  title: "Sunset Fete",
  startsAt: "2026-12-05T23:00:00Z",
  venue: "Grand Anse",
  summary: "Soca on the beach.",
} as PublicEvent;
const group = {
  slug: "run-club",
  name: "Run Club",
  tagline: "Saturday 6 am runs.",
} as Group;

describe("events llms.txt", () => {
  it("lists every sitemap page except the home page, with titles", () => {
    const text = buildLlmsText(SITE, { events: [event], groups: [group] });
    expect(text.startsWith("# Barrels Events\n\n> ")).toBe(true);
    for (const { url } of buildSitemap(SITE, {
      events: [event],
      groups: [group],
    })) {
      if (url !== `${SITE}/`) {
        expect(text).toContain(`(${url})`);
      }
    }
  });

  it("gives an event its Grenada date, venue and summary", () => {
    const text = buildLlmsText(SITE, { events: [event], groups: [] });
    expect(text).toContain(
      "- [Sunset Fete](https://events.barrels.gd/events/sunset-fete): Sat, 5 Dec 2026, 7:00 pm. Grand Anse. Soca on the beach."
    );
  });

  it("says a list could not be read instead of claiming there are none", () => {
    const text = buildLlmsText(SITE, { events: null, groups: [] });
    expect(text).toContain("could not be read");
    expect(text).toContain("No groups are listed yet.");
  });

  it("never links a private address", () => {
    const text = buildLlmsText(SITE, { events: [event], groups: [group] });
    expect(text).not.toMatch(PRIVATE_PATH);
  });
});
