// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AccountTabs } from "./account-tabs";

vi.mock("@/lib/account-links", () => ({
  accountPageHref: (path: string) => `https://account.barrels.gd${path}`,
}));

describe("AccountTabs", () => {
  it("lists the account tabs in order", () => {
    render(<AccountTabs current="/" />);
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
    render(<AccountTabs current="/apps" />);
    expect(screen.getByRole("link", { name: "Apps" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "Profile" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("sends the moved security tabs to the account app", () => {
    render(<AccountTabs current="/" />);
    expect(screen.getByRole("link", { name: "Password" })).toHaveAttribute(
      "href",
      "https://account.barrels.gd/security/password"
    );
    expect(screen.getByRole("link", { name: "Security" })).toHaveAttribute(
      "href",
      "https://account.barrels.gd/security"
    );
    expect(screen.getByRole("link", { name: "Sessions" })).toHaveAttribute(
      "href",
      "https://account.barrels.gd/security/sessions"
    );
  });
});
