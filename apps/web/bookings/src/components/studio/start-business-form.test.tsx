import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/studio/signup/actions", () => ({
  startBusinessAction: vi.fn(),
}));

import { StartBusinessForm } from "./start-business-form";

const NAILS_OPTION = /^Nails/u;
const MASSAGE_OPTION = /^Massage and spa/u;
const NO_SERVICES_OPTION = /^Start with no services/u;
const BLANK_OPTION = /^Blank/u;
const NO_SUGGESTED = /no suggested list for this kind/u;

const TEMPLATES = [
  {
    key: "nails" as const,
    label: "Nails",
    business_type: "beauty" as const,
    services: [
      { name: "Manicure", duration_min: 45, price_minor: 6000 },
      { name: "Acrylic set", duration_min: 90, price_minor: 15_000 },
    ],
  },
  {
    key: "massage-spa" as const,
    label: "Massage and spa",
    business_type: "beauty" as const,
    services: [{ name: "Facial", duration_min: 60, price_minor: 16_000 }],
  },
  {
    key: "blank" as const,
    label: "Blank",
    business_type: "other" as const,
    services: [],
  },
];

function renderForm() {
  return render(
    <StartBusinessForm
      ownerName="Maya"
      templates={TEMPLATES}
      trialDays={30}
      turnstileSiteKey=""
    />
  );
}

function preview() {
  return screen.getByRole("region", { name: "Your booking page" });
}

describe("StartBusinessForm", () => {
  it("previews the typed name over the first suggested list for the chosen kind", () => {
    renderForm();
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Glow Nail Studio" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Beauty" }));

    expect(screen.getByRole("radio", { name: NAILS_OPTION })).toBeChecked();
    const page = within(preview());
    expect(page.getByText("Glow Nail Studio")).toBeInTheDocument();
    expect(page.getByText("Manicure")).toBeInTheDocument();
    expect(page.getByText("EC$150")).toBeInTheDocument();
    expect(page.getByText("45 min with Maya")).toBeInTheDocument();
  });

  it("follows another list, and none", () => {
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: "Beauty" }));
    fireEvent.click(screen.getByRole("radio", { name: MASSAGE_OPTION }));
    expect(within(preview()).getByText("Facial")).toBeInTheDocument();
    expect(within(preview()).queryByText("Manicure")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: NO_SERVICES_OPTION }));
    expect(
      within(preview()).getByText(
        "Your services appear here. Add them after this step."
      )
    ).toBeInTheDocument();
  });

  it("offers only no services for a kind with no suggested list, and never Blank", () => {
    renderForm();
    fireEvent.click(screen.getByRole("radio", { name: "Auto" }));

    expect(
      screen.getByRole("radio", { name: NO_SERVICES_OPTION })
    ).toBeChecked();
    expect(screen.queryByRole("radio", { name: BLANK_OPTION })).toBeNull();
    expect(screen.getByText(NO_SUGGESTED)).toBeInTheDocument();
  });

  it("says the trial and that nothing is public yet", () => {
    renderForm();
    expect(
      screen.getByText(
        "Free for 30 days. Your booking page stays closed until you open it."
      )
    ).toBeInTheDocument();
    expect(within(preview()).getByText("Not open yet")).toBeInTheDocument();
  });
});
