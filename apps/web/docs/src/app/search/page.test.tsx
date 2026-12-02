import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("content-collections", () => ({
  allHurricanepages: [
    {
      _meta: { path: "hurricane-plan" },
      description: "What to do before a storm",
      title: "Hurricane plan",
    },
  ],
}));

// The static prerender has no router: the browser reads the query (SearchResults).
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
}));

const { default: SearchPage, metadata } = await import("./page");

describe("docs /search (static)", () => {
  it("is noindex and prerenders a heading and a search form with no query", () => {
    expect(metadata.robots).toEqual({ index: false, follow: true });
    // No searchParams prop: the query is read in the browser (SearchResults).
    expect(SearchPage.length).toBe(0);
    const html = renderToStaticMarkup(<SearchPage />);
    expect(html).toContain("Search the documentation");
    expect(html).toContain('name="q"');
  });
});
