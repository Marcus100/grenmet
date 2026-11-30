import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OrganiserLinkList } from "./organiser-link-list";

const LINKS = {
  website: "https://crew.gd/",
  email: "hello@crew.gd",
  phone: "+14734401234",
  whatsapp: "14734405678",
  instagram: "crew.gd",
  facebook: "crew.events",
  tiktok: "crew_gd",
};

describe("OrganiserLinkList", () => {
  it("renders each link as an icon with rel=noopener", () => {
    render(<OrganiserLinkList links={LINKS} />);
    const list = screen.getByRole("list", { name: "Organiser links" });
    const links = within(list).getAllByRole("link");
    expect(links).toHaveLength(7);
    for (const link of links) {
      expect(link).toHaveAttribute("rel", "noopener");
      // An icon, not text: the accessible name comes from aria-label.
      expect(link.textContent).toBe("");
      expect(link.querySelector("svg")).not.toBeNull();
    }
  });

  it("opens other sites in a new tab and names that", () => {
    render(<OrganiserLinkList links={LINKS} />);
    const instagram = screen.getByRole("link", {
      name: "Instagram @crew.gd (opens in a new tab)",
    });
    expect(instagram).toHaveAttribute(
      "href",
      "https://www.instagram.com/crew.gd"
    );
    expect(instagram).toHaveAttribute("target", "_blank");
    expect(
      screen.getByRole("link", { name: "WhatsApp (opens in a new tab)" })
    ).toHaveAttribute("href", "https://wa.me/14734405678");
    expect(
      screen.getByRole("link", { name: "TikTok @crew_gd (opens in a new tab)" })
    ).toHaveAttribute("href", "https://www.tiktok.com/@crew_gd");
  });

  it("keeps email and phone in the same tab", () => {
    render(<OrganiserLinkList links={LINKS} />);
    const email = screen.getByRole("link", { name: "Email hello@crew.gd" });
    expect(email).toHaveAttribute("href", "mailto:hello@crew.gd");
    expect(email).not.toHaveAttribute("target");
    expect(
      screen.getByRole("link", { name: "Call +14734401234" })
    ).toHaveAttribute("href", "tel:+14734401234");
  });

  it("renders nothing without links", () => {
    const { container } = render(<OrganiserLinkList links={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("never links an unsafe stored website", () => {
    render(
      <OrganiserLinkList
        links={{ ...LINKS, website: "javascript:alert(1)", email: null }}
      />
    );
    for (const link of screen.getAllByRole("link")) {
      expect(link.getAttribute("href")).not.toContain("javascript:");
    }
  });
});
