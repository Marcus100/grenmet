import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkBudget,
  gzipBytes,
  measureRoute,
} from "../../scripts/first-load-js.mjs";

const APP_DIR = resolve(import.meta.dirname, "../..");
const SENTRY_IMPORT = /from\s+["']@sentry\/|import\(\s*["']@sentry\//u;
const STATIC_SENTRY_IMPORT = /from\s+["']@sentry\//u;
const SDK_MODULE_STATIC_IMPORT = /from\s+["'][^"']*sentry-browser-sdk["']/u;
const USE_CLIENT = /^\s*["']use client["']/mu;
const SOURCE = /\.(?:ts|tsx)$/u;
const TEST_FILE = /\.test\.(?:ts|tsx)$/u;

function sources(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) sources(path, found);
    else if (SOURCE.test(entry.name) && !TEST_FILE.test(entry.name))
      found.push(path);
  }
  return found;
}

const read = (path: string) => readFileSync(join(APP_DIR, path), "utf8");

// Before Sentry was deferred (#2745) the home page was 306,105 bytes gzipped
// and a business page 343,871. A budget may be tightened, never raised past
// these ceilings, which keep at least 50 KB of that saving (after: 243,294
// and 281,060 in the image build).
const BUDGET_CEILINGS: Record<string, number> = {
  "/": 250_000,
  "/[slug]": 289_000,
};

describe("the first-page JavaScript check", () => {
  // Varied content so gzip sizes are not trivially small.
  const chunks: Record<string, string> = {
    ".next/static/chunks/app.js": Array.from(
      { length: 400 },
      (_, index) => `export const value${index} = ${index * 7919};`
    ).join("\n"),
    ".next/static/chunks/sdk.js": 'const name = "sentry.javascript.nextjs";',
  };
  const readChunk = (path: string) => chunks[path] ?? "";
  const appOnly = [
    { firstLoadChunkPaths: [".next/static/chunks/app.js"], route: "/" },
  ];
  const withSdk = [
    {
      firstLoadChunkPaths: [
        ".next/static/chunks/app.js",
        ".next/static/chunks/sdk.js",
      ],
      route: "/",
    },
  ];
  const appSize = gzipBytes(chunks[".next/static/chunks/app.js"] ?? "");
  const marker = {
    marker: "sentry.javascript.",
    reason: "the Sentry SDK loads lazily",
  };

  it("adds up the gzipped size of the route's first-page files", () => {
    const result = measureRoute(withSdk, "/", readChunk);
    expect(result?.files).toHaveLength(2);
    expect(result?.gzip).toBe(
      appSize + gzipBytes(chunks[".next/static/chunks/sdk.js"] ?? "")
    );
    expect(measureRoute(withSdk, "/missing", readChunk)).toBeNull();
  });

  it("passes at the budget and fails one byte over it", () => {
    const atBudget = { routes: { "/": { maxGzipBytes: appSize } } };
    expect(checkBudget(appOnly, atBudget, readChunk).failures).toEqual([]);

    const over = { routes: { "/": { maxGzipBytes: appSize - 1 } } };
    expect(checkBudget(appOnly, over, readChunk).failures).toEqual([
      `/: first-page JavaScript is ${appSize} bytes gzipped, over the budget of ${appSize - 1} by 1`,
    ]);
  });

  it("fails when a first-page file contains a marker of lazily loaded code", () => {
    const budget = {
      routes: { "/": { maxGzipBytes: 1_000_000, mustNotContain: [marker] } },
    };
    expect(checkBudget(appOnly, budget, readChunk).failures).toEqual([]);
    expect(checkBudget(withSdk, budget, readChunk).failures).toEqual([
      '/: .next/static/chunks/sdk.js contains "sentry.javascript." (the Sentry SDK loads lazily)',
    ]);
  });

  it("fails when a budgeted route is missing from the build", () => {
    const budget = { routes: { "/gone": { maxGzipBytes: 10 } } };
    expect(checkBudget(appOnly, budget, readChunk).failures).toEqual([
      "/gone: not in the build's route list, so its budget cannot be checked",
    ]);
  });

  it("records a budget for the pages visitors land on that keeps Sentry out of them", () => {
    const budget = JSON.parse(read("first-load-js-budget.json")) as {
      routes: Record<
        string,
        { maxGzipBytes: number; mustNotContain?: { marker: string }[] }
      >;
    };
    // The home page and a business's booking page.
    for (const [route, ceiling] of Object.entries(BUDGET_CEILINGS)) {
      const rule = budget.routes[route];
      if (!rule) throw new Error(`no budget for ${route}`);
      expect(rule.maxGzipBytes, route).toBeLessThanOrEqual(ceiling);
      expect(rule.mustNotContain, route).toContainEqual(
        expect.objectContaining({ marker: "sentry.javascript." })
      );
    }
  });

  it("runs in the image build, right after the production build", () => {
    const dockerfile = read("Dockerfile");
    const build = dockerfile.indexOf("turbo run build");
    const check = dockerfile.indexOf(
      "node apps/web/bookings/scripts/first-load-js.mjs"
    );
    expect(build).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(build);
  });
});

describe("browser code never imports Sentry statically", () => {
  const files = [
    "instrumentation-client.ts",
    ...sources(join(APP_DIR, "src")).map((path) => relative(APP_DIR, path)),
  ];
  const browserFiles = files.filter(
    (path) =>
      path === "instrumentation-client.ts" || USE_CLIENT.test(read(path))
  );

  it("finds the browser entry points", () => {
    expect(browserFiles).toContain("instrumentation-client.ts");
    expect(browserFiles).toContain(join("src", "app", "error.tsx"));
    expect(browserFiles).toContain(join("src", "app", "global-error.tsx"));
    // Client components that report a caught error (studio uploads, copy link).
    expect(browserFiles).toContain(
      join("src", "components", "studio", "copy-link-button.tsx")
    );
  });

  it("keeps Sentry and the server reportError out of browser files", () => {
    for (const path of browserFiles) {
      const source = read(path);
      expect(source, `${path} imports Sentry`).not.toMatch(SENTRY_IMPORT);
      expect(source, `${path} imports the server reportError`).not.toContain(
        "@/lib/report-error"
      );
    }
  });

  it("loads Sentry in the browser only through the lazy loader", () => {
    const loader = read(join("src", "lib", "client-error-monitor.ts"));
    expect(loader).toContain('load: () => import("@/lib/sentry-browser-sdk")');
    expect(loader).not.toMatch(STATIC_SENTRY_IMPORT);
    const staticImporters = files.filter((path) =>
      SDK_MODULE_STATIC_IMPORT.test(read(path))
    );
    expect(staticImporters).toEqual([]);
  });
});
