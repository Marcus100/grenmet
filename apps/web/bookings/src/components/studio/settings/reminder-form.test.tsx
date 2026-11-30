import type { BookingProfilePublic } from "@barrelsgd/api-client";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/studio/[orgSlug]/settings/actions", () => ({
  saveProfileAction: vi.fn(),
}));

import { ReminderForm } from "./reminder-form";

const NOT_AGAIN = /is not reminded again/u;

function profile(hours: 2 | 12 | 24 | 48 | undefined): BookingProfilePublic {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organisation_id: "org-1",
    public_slug: "salon",
    display_name: "Salon",
    ...(hours === undefined ? {} : { reminder_lead_hours: hours }),
  } as BookingProfilePublic;
}

describe("reminder lead time", () => {
  it("offers the four choices and starts at 24 hours by default", () => {
    render(<ReminderForm orgSlug="salon" profile={profile(undefined)} />);
    const select = screen.getByRole("combobox", { name: "Reminder" });
    expect(select).toHaveValue("24");
    expect(select).toHaveAttribute("name", "reminderLeadHours");
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual([
      "2 hours before",
      "12 hours before",
      "24 hours before",
      "48 hours before",
    ]);
    expect(screen.getByText(NOT_AGAIN)).toBeVisible();
  });

  it("shows the stored choice and saves as the reminders section", () => {
    const { container } = render(
      <ReminderForm orgSlug="salon" profile={profile(2)} />
    );
    expect(screen.getByRole("combobox", { name: "Reminder" })).toHaveValue("2");
    expect(container.querySelector('input[name="section"]')).toHaveValue(
      "reminders"
    );
    expect(
      screen.getByRole("button", { name: "Save reminder" })
    ).toBeInTheDocument();
  });
});
