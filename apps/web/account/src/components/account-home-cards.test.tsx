import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { accountGroups } from "@/lib/account-sections";
import { AccountCards } from "./account-home-cards";

const NOTIFICATIONS_ROW = /Notification preferences/u;
const DELETE_ROW = /Delete my account/u;

describe("AccountCards", () => {
  it("renders the five groups with a title and summary per row", () => {
    render(<AccountCards groups={accountGroups(null)} />);
    for (const label of [
      "Personal info",
      "Security & sign-in",
      "Bookings & tickets",
      "Organisations & roles",
      "Data & privacy",
    ]) {
      expect(screen.getByRole("region", { name: label })).toBeInTheDocument();
    }
    const security = screen.getByRole("region", { name: "Security & sign-in" });
    for (const title of [
      "Two-step sign-in",
      "Recovery codes",
      "Sessions",
      "Password",
      "Connected apps",
    ]) {
      expect(within(security).getByText(title)).toBeInTheDocument();
    }
  });

  it("shows the password's last-changed date when it is known", () => {
    render(
      <AccountCards
        groups={accountGroups({
          passwordChangedAt: "2026-11-01T10:00:00Z",
          totpEnabled: true,
        })}
      />
    );
    expect(
      screen.getByText("Last changed 1 November 2026")
    ).toBeInTheDocument();
    expect(screen.getByText("On")).toBeInTheDocument();
  });

  it("links notification preferences and delete my account to their pages", () => {
    render(<AccountCards groups={accountGroups(null)} />);
    expect(screen.queryByText("Coming soon")).toBeNull();
    expect(
      screen.getByRole("link", { name: NOTIFICATIONS_ROW })
    ).toHaveAttribute("href", "/notifications");
    expect(screen.getByRole("link", { name: DELETE_ROW })).toHaveAttribute(
      "href",
      "/delete-account"
    );
  });
});
