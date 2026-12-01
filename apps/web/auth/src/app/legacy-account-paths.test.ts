import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("..", import.meta.url));

/** Literal links to the moved account paths. Built links go through accountPageUrl. */
const OLD_LINK =
  /(href\s*[=:]\s*["'`]|["'`])\/(password|sessions)\b|href\s*[=:]\s*["'`]\/security\b/u;

const TEST_FILE = /\.test\.tsx?$/u;
const SOURCE_FILE = /\.tsx?$/u;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return SOURCE_FILE.test(name) ? [path] : [];
  });
}

describe("auth links to moved account pages", () => {
  it("no auth source file links to the old security, password or sessions paths", () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => !TEST_FILE.test(file))
      .filter((file) => OLD_LINK.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));
    // The redirect route handlers build their target with accountPageUrl, so they never match.
    expect(offenders).toEqual([]);
  });
});
