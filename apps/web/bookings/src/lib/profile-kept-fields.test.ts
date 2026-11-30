import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { KEPT_BY_API_UNLESS_NAMED } from "./profile-kept-fields";

// The API's own list. A field listed here that the API does not keep would be
// reset to its default by a section save, so the two must agree. Tests run
// from apps/web/bookings.
const SERVICE = resolve(
  process.cwd(),
  "../../api/fastapi/src/bookings/service.py"
);
const CONTACT_BLOCK = /CONTACT_FIELDS = frozenset\(\s*\{([^}]*)\}/u;
const KEPT_BLOCK = /KEPT_UNLESS_NAMED = CONTACT_FIELDS \| \{([^}]*)\}/u;
const QUOTED = /"([a-z_]+)"/gu;

function names(source: string, block: RegExp): string[] {
  const body = block.exec(source)?.[1];
  if (body === undefined) {
    throw new Error(`No ${block.source} in service.py`);
  }
  return [...body.matchAll(QUOTED)].map((match) => match[1] ?? "");
}

describe("KEPT_BY_API_UNLESS_NAMED", () => {
  it("matches the API's KEPT_UNLESS_NAMED", () => {
    const source = readFileSync(SERVICE, "utf8");
    const api = [
      ...names(source, CONTACT_BLOCK),
      ...names(source, KEPT_BLOCK),
    ].sort();
    expect([...KEPT_BY_API_UNLESS_NAMED].sort()).toEqual(api);
  });
});
