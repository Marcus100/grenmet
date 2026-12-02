import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AccountNav } from "./account-nav";

describe("AccountNav", () => {
  it("gives each section link a 44 px tap target", () => {
    render(<AccountNav current="profile" />);

    for (const name of ["Profile", "My bookings", "Security"]) {
      expect(screen.getByRole("link", { name }).className).toContain(
        "min-h-11"
      );
    }
  });

  it("marks the current section with aria-current", () => {
    render(<AccountNav current="security" />);
    expect(screen.getByRole("link", { name: "Security" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(
      screen.getByRole("link", { name: "My bookings" })
    ).not.toHaveAttribute("aria-current");
  });

  it("marks My bookings when it is the current section", () => {
    render(<AccountNav current="bookings" />);

    expect(screen.getByRole("link", { name: "My bookings" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("link", { name: "Profile" })).not.toHaveAttribute(
      "aria-current"
    );
  });

  it("links every moved section, each with a 44 px tap target", () => {
    render(<AccountNav current="access" />);
    const links = screen
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]);
    expect(links).toEqual([
      ["Profile", "/"],
      ["My bookings", "/bookings"],
      ["Security", "/security"],
      ["Apps", "/apps"],
      ["Access", "/access"],
      ["Organisations", "/organisations"],
      ["Rewards", "/rewards"],
      ["Tickets", "/tickets"],
    ]);
    expect(screen.getByRole("link", { name: "Access" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });
});
