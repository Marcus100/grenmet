import { describe, expect, it } from "vitest";
import { APPS, appLabel } from "./apps";
import { postFrontMatter } from "./post-schema";

const base = {
  content: "",
  title: "Title",
  summary: "Summary",
  date: "2026-12-06",
};

describe("postFrontMatter", () => {
  it("accepts an older post with none of the new fields", () => {
    const parsed = postFrontMatter.parse(base);
    expect(parsed.breaking).toBe(false);
    expect(parsed.apps).toBeUndefined();
    expect(parsed.highlights).toBeUndefined();
  });

  it("accepts apps from the fixed list, highlights and breaking", () => {
    const parsed = postFrontMatter.parse({
      ...base,
      apps: ["bookings", "gms"],
      highlights: ["One", "Two", "Three"],
      breaking: true,
    });
    expect(parsed.apps).toEqual(["bookings", "gms"]);
    expect(parsed.breaking).toBe(true);
  });

  it("rejects an app that is not in the list", () => {
    expect(
      postFrontMatter.safeParse({ ...base, apps: ["not-an-app"] }).success
    ).toBe(false);
  });

  it("keeps highlights between three and six lines", () => {
    expect(
      postFrontMatter.safeParse({ ...base, highlights: ["a", "b"] }).success
    ).toBe(false);
    expect(
      postFrontMatter.safeParse({
        ...base,
        highlights: ["a", "b", "c", "d", "e", "f", "g"],
      }).success
    ).toBe(false);
  });
});

describe("apps", () => {
  it("has a label for every slug", () => {
    for (const slug of APPS) {
      expect(appLabel(slug).length).toBeGreaterThan(0);
    }
    expect(appLabel("bookings")).toBe("Bookings");
  });
});
