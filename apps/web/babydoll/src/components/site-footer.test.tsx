// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SOCIALS } from "@/data/site";
import { SiteFooter } from "./site-footer";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

const LOWER_MONT_TOUT = /Lower Mont Tout/u;
const SUPPORT_TEXT = /Website support/iu;
const SUPPORT_ADDRESS = /support@barrels\.gd/iu;

describe("SiteFooter", () => {
  it("keeps the Barrels credit linked", () => {
    render(<SiteFooter />);
    expect(
      screen.getByRole("link", { name: "Barrels Grenada" })
    ).toHaveAttribute("href", "https://barrels.gd/");
  });

  it("lists the Explore links without Home", () => {
    render(<SiteFooter />);
    const explore = screen.getByRole("navigation", { name: "Footer" });
    expect(
      within(explore)
        .getAllByRole("link")
        .map((link) => link.textContent)
    ).toEqual(["Services", "Portfolio", "About us", "Training", "Contact us"]);
  });

  it("does not repeat the address, the appointment pill or the social links", () => {
    const { container } = render(<SiteFooter />);
    expect(container.querySelector("address")).toBeNull();
    expect(container.querySelector(".appt")).toBeNull();
    expect(screen.queryByText("By appointment only")).not.toBeInTheDocument();
    expect(screen.queryByText(LOWER_MONT_TOUT)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Social" })
    ).not.toBeInTheDocument();
    for (const social of SOCIALS)
      expect(
        screen.queryByRole("link", { name: social.name })
      ).not.toBeInTheDocument();
  });

  it("has no website support line", () => {
    const { container } = render(<SiteFooter />);
    expect(container.textContent).not.toMatch(SUPPORT_TEXT);
    expect(container.textContent).not.toMatch(SUPPORT_ADDRESS);
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
  });
});
