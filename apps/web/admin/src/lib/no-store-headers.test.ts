import { describe, expect, it } from "vitest";
import { noStoreHeaderRules } from "@/lib/no-store-headers";

describe("noStoreHeaderRules", () => {
  it("marks every invoice page no-store", () => {
    expect(noStoreHeaderRules()).toEqual([
      {
        source: "/invoices/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ]);
  });
});
