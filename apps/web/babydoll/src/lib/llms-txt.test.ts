import { describe, expect, it } from "vitest";
import {
  NAV,
  ONLINE_BOOKING_URL,
  PACKAGES,
  SERVICE_MENU,
  SITE_URL,
} from "@/data/site";
import { buildLlmsText } from "./llms-txt";

describe("babydoll llms.txt", () => {
  const text = buildLlmsText();

  it("starts with the llmstxt.org header and the booking link", () => {
    expect(text.startsWith("# Babydoll Beauty Bar\n\n> ")).toBe(true);
    expect(text).toContain(`(${ONLINE_BOOKING_URL})`);
  });

  it("lists every page in the navigation", () => {
    for (const item of NAV) {
      expect(text).toContain(
        item.href === "/" ? `(${SITE_URL}/)` : `(${SITE_URL}${item.href})`
      );
    }
  });

  it("lists every service and package with its EC$ price", () => {
    const services = SERVICE_MENU.flatMap((category) =>
      category.groups.flatMap((group) => group.services)
    );
    for (const service of services) {
      expect(text).toContain(`${service.name}](`);
      expect(text).toContain(`EC$${service.price}`);
    }
    for (const offer of PACKAGES) {
      expect(text).toContain(`[${offer.name}](`);
    }
  });
});
