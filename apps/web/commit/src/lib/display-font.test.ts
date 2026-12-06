import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readFontFacts } from "@/lib/font-tables";
import { allPosts } from "../../.content-collections/generated";

// The display face is a cut-down copy of a larger font (src/fonts/README.md).
// These checks keep it small and make sure a new post or interface string
// cannot ask it for a character it does not have.

const source = path.resolve(import.meta.dirname, "..");
const fontFile = readFileSync(
  path.join(source, "fonts/commit-display.var.woff2")
);
const font = readFontFacts(fontFile);

const MAX_FONT_BYTES = 45_000;
const WHITESPACE = /\s/u;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//gu;
// A line comment, but not the "//" in a URL such as https://.
const LINE_COMMENT = /(^|[^:"'`])\/\/.*$/gmu;
const SOURCE_FILE = /\.tsx?$/u;
const TEST_FILE = /\.test\.tsx?$/u;
const NAME_TYPOGRAPHIC_FAMILY = 16;
const NAME_FAMILY = 1;
const NAME_LICENCE = 13;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    // Metadata and feed text live in .ts files too; tests are not rendered.
    const rendered =
      SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name);
    return rendered ? [full] : [];
  });
}

/** Source text without comments, so a comment's character does not count as rendered. */
function withoutComments(text: string): string {
  return text.replace(BLOCK_COMMENT, " ").replace(LINE_COMMENT, "$1");
}

function missingCharacters(text: string): string[] {
  const missing = new Set<string>();
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (!(WHITESPACE.test(character) || font.codePoints.has(codePoint))) {
      missing.add(
        `${character} (U+${codePoint.toString(16).toUpperCase().padStart(4, "0")})`
      );
    }
  }
  return [...missing];
}

describe("display font", () => {
  it("stays under the 45 KB budget", () => {
    expect(fontFile.byteLength).toBeLessThan(MAX_FONT_BYTES);
  });

  it("is named Commit Display, with no Mona Sans name except the licence notice", () => {
    expect(font.names.get(NAME_TYPOGRAPHIC_FAMILY)).toBe("Commit Display");
    expect(font.names.get(NAME_FAMILY)?.startsWith("Commit Display")).toBe(
      true
    );
    for (const [id, value] of font.names) {
      if (id !== NAME_LICENCE) {
        expect(value, `name ID ${id}`).not.toContain("Mona Sans");
      }
    }
  });

  it("carries the licence notice in name ID 13", () => {
    expect(font.names.get(NAME_LICENCE)).toContain("SIL Open Font License");
  });

  it("varies by weight only", () => {
    expect(font.axes).toEqual([{ tag: "wght", min: 200, max: 900 }]);
  });

  it("is declared with the weight range the file has", () => {
    const layout = readFileSync(path.join(source, "app/layout.tsx"), "utf8");
    expect(layout).toContain('src: "../fonts/commit-display.var.woff2"');
    expect(layout).toContain('weight: "200 900"');
  });

  it("covers every character used in the posts", () => {
    expect(allPosts.length).toBeGreaterThan(0);
    const text = allPosts
      .map((post) => `${post.title}\n${post.summary}\n${post.content}`)
      .join("\n");
    expect(missingCharacters(text)).toEqual([]);
  });

  it("covers every character used in the interface", () => {
    const files = sourceFiles(source);
    expect(files.length).toBeGreaterThan(0);
    const text = files
      .map((file) => withoutComments(readFileSync(file, "utf8")))
      .join("\n");
    expect(missingCharacters(text)).toEqual([]);
  });

  it("reports a character the font does not have", () => {
    expect(missingCharacters("Grenada 中")).toEqual(["中 (U+4E2D)"]);
  });
});
