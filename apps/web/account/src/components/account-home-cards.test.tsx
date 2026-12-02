import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { accountGroups } from "@/lib/account-sections";
import { AccountCards } from "./account-home-cards";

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

  it("keeps unbuilt pages as Coming soon rows, not links", () => {
    render(<AccountCards groups={accountGroups(null)} />);
    expect(screen.getAllByText("Coming soon")).toHaveLength(2);
    for (const title of ["Notification preferences", "Delete my account"]) {
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: new RegExp(title, "u") })
      ).toBeNull();
    }
  });
});
