// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountTabs } from "./account-tabs";

vi.mock("@/lib/account-links", () => ({
  accountPageHref: (path: string) => `https://account.barrels.gd${path}`,
}));

describe("AccountTabs", () => {
  it("lists the account tabs in order", () => {
    render(<AccountTabs current="/organisations" />);
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      [
        "Profile",
        "Password",
        "Security",
        "Sessions",
        "Apps",
        "Organisations",
        "Tickets",
        "Rewards",
        "Access",
      ]
    );
  });

  it("marks only the current tab", () => {
    render(<AccountTabs current="/organisations" />);
    expect(screen.getByRole("link", { name: "Organisations" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "Profile" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("sends every moved tab to the account app, and keeps Organisations here", () => {
    render(<AccountTabs current="/organisations" />);
    const hrefs = Object.fromEntries(
      screen
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")])
    );
    expect(hrefs).toEqual({
      Profile: "https://account.barrels.gd/",
      Password: "https://account.barrels.gd/security/password",
      Security: "https://account.barrels.gd/security",
      Sessions: "https://account.barrels.gd/security/sessions",
      Apps: "https://account.barrels.gd/apps",
      Organisations: "/organisations",
      Tickets: "https://account.barrels.gd/tickets",
      Rewards: "https://account.barrels.gd/rewards",
      Access: "https://account.barrels.gd/access",
    });
  });
});
