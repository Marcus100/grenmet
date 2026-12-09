import { describe, expect, it } from "vitest";
import { mailLinksFor } from "./mail-links";

describe("mailLinksFor", () => {
  it("puts Gmail first for a Gmail or unknown address", () => {
    expect(mailLinksFor("jane@gmail.com")[0]?.label).toBe("Open Gmail");
    expect(mailLinksFor("jane@work.example")[0]?.label).toBe("Open Gmail");
  });

  it("puts Outlook first for a Microsoft address, in any letter case", () => {
    expect(mailLinksFor("jane@Outlook.com")[0]?.label).toBe("Open Outlook");
    expect(mailLinksFor("jane@hotmail.com")[0]?.label).toBe("Open Outlook");
  });

  it("always offers both, over https", () => {
    const links = mailLinksFor("jane@example.com");
    expect(links.map((link) => link.label).sort()).toEqual([
      "Open Gmail",
      "Open Outlook",
    ]);
    for (const link of links)
      expect(link.href.startsWith("https://")).toBe(true);
  });
});
