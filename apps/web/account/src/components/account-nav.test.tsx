import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AccountNav } from "./account-nav";

describe("AccountNav", () => {
  it("links every section, each at least 48 px tall", () => {
    render(<AccountNav current="access" />);
    const links = screen.getAllByRole("link");
    expect(
      links.map((link) => [link.textContent, link.getAttribute("href")])
    ).toEqual([
      ["Home", "/"],
      ["Personal info", "/profile"],
      ["Security", "/security"],
      ["Apps", "/apps"],
      ["Access", "/access"],
      ["Organisations", "/organisations"],
      ["My bookings", "/bookings"],
      ["Tickets", "/tickets"],
      ["Rewards", "/rewards"],
    ]);
    for (const link of links) {
      expect(link.className).toContain("min-h-12");
    }
  });

  it("marks only the active item, as a filled pill", () => {
    render(<AccountNav current="security" />);
    const active = screen.getByRole("link", { name: "Security" });
    expect(active).toHaveAttribute("aria-current", "page");
    expect(active.className).toContain("bg-primary");
    expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("marks Personal info on the profile pages, not Home", () => {
    render(<AccountNav current="profile" />);
    expect(screen.getByRole("link", { name: "Personal info" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
  });
});
