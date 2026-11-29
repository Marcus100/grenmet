import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  removeTimeOffAction: vi.fn(),
  saveTimeOffAction: vi.fn(),
}));
vi.mock("@/app/studio/[orgSlug]/settings/actions", () => actions);

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { BlockTimeButton } from "./block-time";

const DAY = "2026-11-20";
const MAYA = "33333333-3333-4333-8333-333333333333";
const KOFI = "66666666-6666-4666-8666-666666666666";
const ZONE = "America/Grenada";
const OPEN = /^Block this time$/u;
const SUBMIT = "Block time";
const ALERT_TITLE = "That time is not free.";
const ALERT_NEXT = "Pick another time, or check the bookings on this day.";

function renderButton(
  overrides: Partial<Parameters<typeof BlockTimeButton>[0]> = {}
) {
  return render(
    <BlockTimeButton
      day={DAY}
      defaultProviderId={MAYA}
      orgSlug="sea-salt"
      providers={[
        { id: MAYA, name: "Maya" },
        { id: KOFI, name: "Kofi" },
      ]}
      zone={ZONE}
      {...overrides}
    />
  );
}

function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  return screen.findByRole("dialog");
}

beforeEach(() => {
  vi.clearAllMocks();
  actions.saveTimeOffAction.mockResolvedValue({
    status: "success",
    message: "Time off added.",
  });
});

describe("block action", () => {
  it("opens prefilled with the day, the default person and the business clock", async () => {
    renderButton();
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent("Customers cannot book a blocked time");
    expect(dialog).toHaveTextContent(
      `Dates are on the business clock (${ZONE})`
    );
    expect(screen.getByLabelText("Starts")).toHaveValue(`${DAY}T09:00`);
    expect(screen.getByLabelText("Ends")).toHaveValue(`${DAY}T10:00`);
    expect(screen.getByLabelText("Person")).toHaveValue(MAYA);
  });

  it("submits the chosen person and times to the time-off action, then refreshes the agenda", async () => {
    renderButton();
    await openDialog();
    fireEvent.change(screen.getByLabelText("Person"), {
      target: { value: KOFI },
    });
    fireEvent.change(screen.getByLabelText("Reason (optional)"), {
      target: { value: "Walk-in" },
    });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(actions.saveTimeOffAction).toHaveBeenCalledTimes(1);
    const [orgSlug, , formData] = actions.saveTimeOffAction.mock.calls[0] ?? [];
    expect(orgSlug).toBe("sea-salt");
    const data = formData as FormData;
    expect(data.get("providerId")).toBe(KOFI);
    expect(data.get("startsAt")).toBe(`${DAY}T09:00`);
    expect(data.get("endsAt")).toBe(`${DAY}T10:00`);
    expect(data.get("reason")).toBe("Walk-in");
  });

  it("confirms the block in the agenda and closes the dialog", async () => {
    renderButton();
    await openDialog();
    fireEvent.click(screen.getByRole("button", { name: SUBMIT }));
    expect(
      await screen.findByText("Time blocked. It shows below.")
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
  });
});

describe("error state", () => {
  it("keeps what was typed and shows the refusal in an alert", async () => {
    actions.saveTimeOffAction.mockResolvedValue({
      status: "error",
      kind: "conflict",
      message: ALERT_TITLE,
      nextStep: ALERT_NEXT,
      fields: { endsAt: "The end must be after the start." },
    });
    renderButton();
    await openDialog();
    fireEvent.change(screen.getByLabelText("Ends"), {
      target: { value: `${DAY}T08:00` },
    });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(ALERT_TITLE);
    expect(alert).toHaveTextContent(ALERT_NEXT);
    expect(screen.getByText("The end must be after the start.")).toBeVisible();
    expect(screen.getByLabelText("Ends")).toHaveAttribute(
      "aria-invalid",
      "true"
    );
    expect(screen.getByLabelText("Ends")).toHaveValue(`${DAY}T08:00`);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
