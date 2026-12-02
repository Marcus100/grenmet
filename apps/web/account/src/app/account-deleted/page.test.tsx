// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AccountDeletedPage from "./page";

const SIGNED_OUT = /signed out on every device/u;

describe("AccountDeletedPage", () => {
  it("confirms the deletion without reading any session", () => {
    render(<AccountDeletedPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Your account is deleted" })
    ).toBeInTheDocument();
    expect(screen.getByText(SIGNED_OUT)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Barrels" })).toHaveAttribute(
      "href",
      "https://barrels.gd"
    );
  });
});
