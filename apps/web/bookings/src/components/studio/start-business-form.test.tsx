import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/studio/signup/actions", () => ({
  startBusinessAction: vi.fn(),
}));

import { startBusinessAction } from "@/app/studio/signup/actions";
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

function keyValue(container: HTMLElement): string {
  return (
    container.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')
      ?.value ?? ""
  );
}

function fillIn() {
  fireEvent.change(screen.getByLabelText("Business name"), {
    target: { value: "Glow Nail Studio" },
  });
  fireEvent.click(screen.getByRole("radio", { name: "Beauty" }));
}

describe("StartBusinessForm submit", () => {
  beforeEach(() => {
    vi.mocked(startBusinessAction).mockReset();
  });

  it("keeps the button off until a name and a kind are given", () => {
    renderForm();
    const button = screen.getByRole("button", { name: "Create my business" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Glow" },
    });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Beauty" }));
    expect(button).toBeEnabled();
  });

  it("makes a new key after a refusal, and keeps it after a fault", async () => {
    const { container } = renderForm();
    fillIn();
    const first = keyValue(container);
    expect(first).not.toBe("");

    vi.mocked(startBusinessAction).mockResolvedValueOnce({
      status: "error",
      kind: "unavailable",
      message: "We could not create your business just now.",
      nextStep: "Wait a moment and press Create my business again.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Create my business" }));
    await screen.findByText("We could not create your business just now.");
    expect(keyValue(container)).toBe(first);

    vi.mocked(startBusinessAction).mockResolvedValueOnce({
      status: "error",
      kind: "invalid",
      message: "Check the business name and try again.",
      nextStep: "Fix it and press Create my business again.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Create my business" }));
    await screen.findByText("Check the business name and try again.");
    await waitFor(() => expect(keyValue(container)).not.toBe(first));
    expect(screen.getByRole("alert")).toHaveFocus();
    expect(screen.getByLabelText("Business name")).toHaveValue(
      "Glow Nail Studio"
    );
  });
});
