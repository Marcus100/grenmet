import { readdirSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Issue #1966: the cross-document view transition opt-in must not reach the
// Studio. Only the public routes import page-transitions.css, so only they
// opt in; globals.css (imported by the root layout for every route) must not.

const APP_DIR = resolve(process.cwd(), "src/app");
const OPT_IN_FILE = "page-transitions.css";
const SOURCE_FILE = /\.(tsx?|css)$/u;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((entry) => SOURCE_FILE.test(entry) && !entry.endsWith(".test.ts"))
    .map((entry) => resolve(dir, entry));
}

function importsOptIn(file: string): boolean {
  return readFileSync(file, "utf8").includes(OPT_IN_FILE);
}

describe("view transition opt-in scope (#1966)", () => {
  it("is not in the root stylesheet, which every route loads", () => {
    const globals = readFileSync(resolve(APP_DIR, "globals.css"), "utf8");
    expect(globals).not.toContain("@view-transition");
    expect(globals).not.toContain("view-transition-name");
  });

  it("is defined once, with the opt-in rule", () => {
    const optIn = readFileSync(resolve(APP_DIR, OPT_IN_FILE), "utf8");
    expect(optIn.match(/@view-transition \{/gu)).toHaveLength(1);
  });

  it("is never imported by a Studio route", () => {
    const studioDir = resolve(APP_DIR, "studio");
    const offenders = sourceFiles(studioDir)
      .filter(importsOptIn)
      .map((file) => file.slice(APP_DIR.length + 1));
    expect(offenders).toEqual([]);
  });

  it("is imported by the public route entries", () => {
    const importers = sourceFiles(APP_DIR)
      .filter(importsOptIn)
      .map((file) =>
        file
          .slice(APP_DIR.length + sep.length)
          .split(sep)
          .join("/")
      )
      .sort();
    expect(importers).toEqual(
      [
        "[slug]/layout.tsx",
        "checkout/return/page.tsx",
        "page.tsx",
        "reminders/stop/[token]/page.tsx",
        "signin/page.tsx",
      ].sort()
    );
  });
});
