import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { docsHref, docsPageHref, docsPages, findDocsPage } from "./pages";

const contentDir = path.resolve(import.meta.dirname, "../../content/docs");

const MDX_EXTENSION = /\.mdx$/u;

function slugsOnDisk(dir = contentDir, prefix = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? slugsOnDisk(path.join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name.replace(MDX_EXTENSION, "")}`]
  );
}

describe("staff documentation pages", () => {
  it("compiles every content file, so every former page can be opened", () => {
    expect(docsPages.map((page) => page.path).sort()).toEqual(
      slugsOnDisk().sort()
    );
    expect(docsPages).toHaveLength(39);
  });

  it("finds the landing page and a nested page", () => {
    expect(findDocsPage()?.path).toBe("index");
    expect(findDocsPage(["pre-season", "general"])?.title).toBeTruthy();
    expect(findDocsPage(["no-such-page"])).toBeUndefined();
  });

  it("keeps the hurricane plan and the staff guide", () => {
    for (const slug of [
      "hurricane-plan",
      "quickstart",
      "appendix/emergency-personnel",
    ]) {
      expect(findDocsPage(slug.split("/"))).toBeDefined();
    }
  });

  it("moves internal links under /docs and leaves other links alone", () => {
    expect(docsHref("/quickstart")).toBe("/docs/quickstart");
    expect(docsHref("/")).toBe("/docs");
    expect(docsHref("/docs/quickstart")).toBe("/docs/quickstart");
    expect(docsHref("https://example.com/a")).toBe("https://example.com/a");
    expect(docsHref("#top")).toBe("#top");
    expect(docsPageHref("index")).toBe("/docs");
    expect(docsPageHref("pre-season/general")).toBe("/docs/pre-season/general");
  });
});
