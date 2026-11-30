import { describe, expect, it } from "vitest";
import type { PageDoc } from "./content-utils";
import { buildLlmsText } from "./llms-txt";
import { buildSitemap } from "./sitemap-utils";

const SITE = "https://mbia.gd";
const pages: PageDoc[] = [
  {
    section: "travel",
    slug: "check-in-procedures",
    title: "Check-in Procedures",
    dek: "Arrive three hours early.",
    draft: false,
  },
  {
    section: "news",
    slug: "draft-notice",
    title: "Draft notice",
    dek: "Not yet.",
    draft: true,
  },
];

describe("mbia llms.txt", () => {
  const text = buildLlmsText(pages, SITE);

  it("starts with the llmstxt.org header", () => {
    expect(text.startsWith("# Grenada Airports Authority\n\n> ")).toBe(true);
  });

  it("links every page the sitemap lists except the home page", () => {
    for (const { url } of buildSitemap(pages, SITE)) {
      if (url !== SITE) {
        expect(text).toContain(`(${url})`);
      }
    }
  });

  it("lists a published page with its dek and leaves drafts out", () => {
    expect(text).toContain(
      "- [Check-in Procedures](https://mbia.gd/travel/check-in-procedures): Arrive three hours early."
    );
    expect(text).not.toContain("draft-notice");
  });
});
