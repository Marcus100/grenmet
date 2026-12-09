// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AuthShell } from "./auth-shell";

describe("AuthShell", () => {
  it("renders the Barrels mark, the page content and the support address", () => {
    render(
      <AuthShell>
        <p>Form goes here</p>
      </AuthShell>
    );
    expect(screen.getByRole("link", { name: "Barrels" })).toHaveAttribute(
      "href",
      "/"
    );
    expect(screen.getByText("Form goes here")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "support@barrels.gd" })
    ).toHaveAttribute("href", "mailto:support@barrels.gd");
  });

  it("anchors the content to the top so late-arriving content cannot move it (#3203)", () => {
    render(
      <AuthShell>
        <p>Form</p>
      </AuthShell>
    );
    // Vertical centring moved the whole column whenever the page grew while it
    // streamed in (layout shift 0.16 to 0.21 at phone width).
    expect(screen.getByRole("main").className).not.toContain("justify-center");
  });

  it("offers the privacy choices on every page", () => {
    render(
      <AuthShell>
        <p>Form</p>
      </AuthShell>
    );
    expect(
      screen.getByRole("button", { name: "Privacy choices" })
    ).toBeInTheDocument();
  });

  it("never lists other organisations' apps to a signed-out visitor", () => {
    render(
      <AuthShell>
        <p>Form</p>
      </AuthShell>
    );
    expect(
      screen.queryByRole("navigation", { name: "Apps" })
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("app-panel")).toBeNull();
    expect(screen.queryByText("Staff console (superusers only)")).toBeNull();
  });

  it("shows the sidebar only when a signed-in page passes one", () => {
    render(
      <AuthShell sidebar={<nav aria-label="Apps">Your apps</nav>}>
        <p>Account</p>
      </AuthShell>
    );
    expect(
      screen.getByRole("navigation", { name: "Apps" })
    ).toBeInTheDocument();
    expect(screen.getByTestId("app-panel")).toBeInTheDocument();
  });

  it("makes the main landmark the skip-link target", () => {
    render(
      <AuthShell>
        <p>Form</p>
      </AuthShell>
    );
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "main-content");
    expect(main).toHaveAttribute("tabindex", "-1");
  });
});
