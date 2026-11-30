import { describe, expect, it } from "vitest";
import { buildLlmsText } from "./llms-txt";
import { sitemapPaths } from "./sitemap-paths";

const SITE = "https://weather.gd";

describe("gms llms.txt", () => {
  const text = buildLlmsText(SITE);
  const linked = new Set(
    [...text.matchAll(/\]\((https:\/\/[^)]+)\)/gu)].map(
      ([, url]) => new URL(url ?? "").pathname
    )
  );

  it("starts with the llmstxt.org header", () => {
    expect(text.startsWith("# Grenada Meteorological Service\n\n> ")).toBe(
      true
    );
  });

  it("links every page the sitemap lists except the home page", () => {
    for (const path of sitemapPaths()) {
      if (path !== "/") {
        expect(linked.has(path), path).toBe(true);
      }
    }
  });

  it("links nothing the sitemap leaves out (planned or noindex pages)", () => {
    const listed = new Set(sitemapPaths());
    for (const path of linked) {
      expect(listed.has(path), path).toBe(true);
    }
    expect(linked.has("/preview")).toBe(false);
  });
});
