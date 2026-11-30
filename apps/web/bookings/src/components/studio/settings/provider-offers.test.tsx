import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OfferRow } from "@/lib/provider-offers";

const actions = vi.hoisted(() => ({
  clearProviderOfferAction: vi.fn(),
  saveProviderOfferAction: vi.fn(),
}));
vi.mock("@/app/studio/[orgSlug]/settings/actions", () => actions);

import { ProviderOffers } from "./provider-offers";

const CUT = "11111111-1111-4111-8111-111111111111";
const COLOUR = "22222222-2222-4222-8222-222222222222";
const PROVIDER = "33333333-3333-4333-8333-333333333333";
const SECTION = /Prices and lengths/u;
const NONE = /No services for this person yet/u;
const UNAVAILABLE = /could not be loaded/u;
const SAVE = "Save price and length";
const CLEAR = "Use the service's price and length";
const PRICE = /^Their price \(XCD\)$/u;
const SET_PERSON = /This person: EC\$150, 2 hr \(set for this person\)/u;
const OWN_PERSON = /This person: EC\$50, 30 min \(the service's own\)/u;
const TICK_FIRST = /Tick the services they offer in the form above/u;
const LENGTH = /^Their length \(minutes\)$/u;

// The service's own: a cut at EC$50 for 30 minutes. The colour is set for this person.
const cut: OfferRow = {
  baseDurationMin: 30,
  basePriceMinor: 5000,
  durationMin: 30,
  hasOverride: false,
  name: "Cut",
  ownDurationMin: null,
  ownPriceMinor: null,
  priceMinor: 5000,
  serviceId: CUT,
};
const colour: OfferRow = {
  baseDurationMin: 90,
  basePriceMinor: 12_000,
  durationMin: 120,
  hasOverride: true,
  name: "Colour",
  ownDurationMin: 120,
  ownPriceMinor: 15_000,
  priceMinor: 15_000,
  serviceId: COLOUR,
};

function at<T>(items: T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new Error(`no item at ${index}`);
  }
  return item;
}

function section(
  overrides: Partial<Parameters<typeof ProviderOffers>[0]> = {}
) {
  return render(
    <ProviderOffers
      currency="XCD"
      editable
      orgSlug="sea-salt"
      providerId={PROVIDER}
      rows={[cut, colour]}
      {...overrides}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("provider prices and lengths", () => {
  it("lists each service with the service's own and this person's values", () => {
    section();
    expect(screen.getByText(SECTION)).toBeInTheDocument();
    expect(screen.getByText("Cut")).toBeInTheDocument();
    expect(screen.getByText("Colour")).toBeInTheDocument();
    expect(screen.getByText("Service: EC$50, 30 min")).toBeInTheDocument();
    expect(screen.getByText(SET_PERSON)).toBeInTheDocument();
    expect(screen.getByText(OWN_PERSON)).toBeInTheDocument();
  });

  it("shows the empty state with what to do next, not a hidden section", () => {
    section({ rows: [] });
    expect(screen.getByText(SECTION)).toBeInTheDocument();
    expect(screen.getByText(NONE)).toBeInTheDocument();
    expect(screen.getByText(TICK_FIRST)).toBeInTheDocument();
  });

  it("says the values could not be read and offers no form", () => {
    section({ rows: null });
    expect(screen.getByText(UNAVAILABLE)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("is read-only for a member: values, no inputs and no buttons", () => {
    section({ editable: false });
    expect(screen.getByText("Cut")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("explains a member's empty list without a form", () => {
    section({ editable: false, rows: [] });
    expect(
      screen.getByText("An owner or admin can choose the services they offer.")
    ).toBeInTheDocument();
  });
});

describe("setting a provider's own price and length", () => {
  it("shows the override in the fields and blanks the service's own", () => {
    section();
    const cutPrice = at(screen.getAllByLabelText(PRICE), 0);
    const cutLength = at(screen.getAllByLabelText(LENGTH), 0);
    expect(cutPrice).toHaveValue("");
    expect(cutPrice).toHaveAttribute("placeholder", "50");
    expect(cutLength).toHaveValue(null);
    expect(cutLength).toHaveAttribute("placeholder", "30");
    const colourPrice = at(screen.getAllByLabelText(PRICE), 1);
    expect(colourPrice).toHaveValue("150");
  });

  it("sends the typed price and length and announces the save", async () => {
    actions.saveProviderOfferAction.mockResolvedValue({
      status: "success",
      message: "Saved. Bookings made from now on use this price and length.",
    });
    section();
    const price = at(screen.getAllByLabelText(PRICE), 0);
    const length = at(screen.getAllByLabelText(LENGTH), 0);
    fireEvent.change(price, { target: { value: "60" } });
    fireEvent.change(length, { target: { value: "45" } });
    fireEvent.click(at(screen.getAllByRole("button", { name: SAVE }), 0));

    expect(
      await screen.findByText(
        "Saved. Bookings made from now on use this price and length."
      )
    ).toBeInTheDocument();
    expect(actions.saveProviderOfferAction).toHaveBeenCalledTimes(1);
    const [, , serviceId, , data] = actions.saveProviderOfferAction.mock
      .calls[0] as [string, string, string, unknown, FormData];
    expect(serviceId).toBe(CUT);
    expect(data.get("price")).toBe("60");
    expect(data.get("length")).toBe("45");
  });

  it("names the field the API or the rules refuse and keeps what was typed", async () => {
    actions.saveProviderOfferAction.mockResolvedValue({
      status: "error",
      kind: "invalid",
      message: "Check the highlighted fields.",
      nextStep: "Fix the highlighted fields.",
      fields: { length: "Enter a whole number of minutes from 5 to 720." },
    });
    section();
    const length = at(screen.getAllByLabelText(LENGTH), 0);
    fireEvent.change(length, { target: { value: "4" } });
    fireEvent.click(at(screen.getAllByRole("button", { name: SAVE }), 0));

    expect(
      await screen.findByText(
        "Enter a whole number of minutes from 5 to 720.",
        {},
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText("Check the highlighted fields.")
    ).toBeInTheDocument();
    expect(length).toHaveValue(4);
    expect(length).toHaveAttribute("aria-invalid", "true");
  });

  it("clears the provider's own values from the clear button", async () => {
    actions.clearProviderOfferAction.mockResolvedValue({
      status: "success",
      message: "Cleared. The service's own price and length apply again.",
    });
    section();
    const clears = screen.getAllByRole("button", { name: CLEAR });
    // Only Colour has an override to clear.
    expect(at(clears, 0)).toBeDisabled();
    expect(at(clears, 1)).toBeEnabled();
    fireEvent.click(at(clears, 1));

    expect(
      await screen.findByText(
        "Cleared. The service's own price and length apply again."
      )
    ).toBeInTheDocument();
    expect(actions.clearProviderOfferAction).toHaveBeenCalledTimes(1);
    const [, , serviceId] = actions.clearProviderOfferAction.mock.calls[0] as [
      string,
      string,
      string,
    ];
    expect(serviceId).toBe(COLOUR);
  });
});
