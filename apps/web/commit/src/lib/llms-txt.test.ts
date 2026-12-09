import { describe, expect, it } from "vitest";
import { buildLlmsText } from "./llms-txt";

const SITE = "https://commit.barrels.gd";

describe("commit llms.txt", () => {
  it("links each post to its release page, with release, date and summary", () => {
    const text = buildLlmsText(`${SITE}/`, [
      {
        slug: "v1-9-0",
        release: "v1.9.0",
        title: "Faster sign-in",
        date: "2026-11-21",
        summary: "One screen.",
      },
      {
        slug: "week-47",
        title: "Week 47",
        date: "2026-11-24",
        summary: "CI queueing.",
      },
    ]);
    expect(text.startsWith("# Commit\n\n> ")).toBe(true);
    expect(text).toContain(
      "- [v1.9.0: Faster sign-in](https://commit.barrels.gd/releases/v1-9-0): 2026-11-21. One screen."
    );
    expect(text).toContain(
      "- [Week 47](https://commit.barrels.gd/releases/week-47): 2026-11-24. CI queueing."
    );
    expect(text).toContain("(https://commit.barrels.gd/feed.xml)");
  });

  it("says when there are no posts", () => {
    expect(buildLlmsText(SITE, [])).toContain("No posts are published yet.");
  });
});
