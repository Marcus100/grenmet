import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// #2348: a Next <Link> prefetches and soft-navigates with a client fetch. For
// sign-in and sign-up addresses that fetch follows a redirect to the auth app,
// which connect-src blocks. These addresses take a plain <a href>.
const SRC = join(import.meta.dirname);
const AUTH_HREF =
  /<Link\b[^>]*href=\{?[^}>]*(\/signin|\/auth\/start|signInPath|signInHrefFor|signUpHref)/su;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sources(path);
    }
    return name.endsWith(".tsx") && !name.endsWith(".test.tsx") ? [path] : [];
  });
}

describe("sign-in links", () => {
  it("never use a Next Link (client prefetch) for sign-in or sign-up", () => {
    const offenders = sources(SRC).filter((path) =>
      AUTH_HREF.test(readFileSync(path, "utf8"))
    );
    expect(offenders).toEqual([]);
  });

  it("the guard catches a Link to /auth/start", () => {
    expect(AUTH_HREF.test('<Link href="/auth/start?returnTo=/">x</Link>')).toBe(
      true
    );
    expect(AUTH_HREF.test('<a href="/signin">x</a>')).toBe(false);
  });
});
