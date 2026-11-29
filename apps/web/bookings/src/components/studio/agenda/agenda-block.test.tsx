import type { BookingExceptionPublic } from "@barrelsgd/api-client";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  removeTimeOffAction: vi.fn(),
  saveTimeOffAction: vi.fn(),
}));
vi.mock("@/app/studio/[orgSlug]/settings/actions", () => actions);

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { AgendaBlock } from "./agenda-block";

const LEAVE = "55555555-5555-4555-8555-555555555555";
const PROVIDER = "33333333-3333-4333-8333-333333333333";
const ZONE = "America/Grenada";
const TIME_RANGE = /9:00.*to.*10:00/u;
const STATUS_WORDS = /Confirmed|Pending|Awaiting/u;
// The trigger also names the period in a screen-reader span, so match the start.
const UNDO = /^Remove block/u;
const FROM_SIX = /^From 6:00\s?pm$/iu;
const UNTIL_NINE = /^Until 9:00\s?am$/iu;
const CONFIRM = "Remove time off";
const REFUSED = "That time off no longer exists.";

// 13:00 UTC is 09:00 in America/Grenada (UTC-4 all year).
const block: BookingExceptionPublic = {
  id: LEAVE,
  provider_id: PROVIDER,
  kind: "time_off",
  starts_at: "2026-11-20T13:00:00Z",
  ends_at: "2026-11-20T14:00:00Z",
  reason: "Walk-in",
};

function renderBlock(
  overrides: Partial<Parameters<typeof AgendaBlock>[0]> = {}
) {
  return render(
    <AgendaBlock
      block={block}
      canManage
      day="2026-11-20"
      orgSlug="sea-salt"
      providerName="Maya"
      timezone={ZONE}
      {...overrides}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  actions.removeTimeOffAction.mockResolvedValue({
    status: "success",
    message: "Time off removed.",
  });
});

describe("how a block is rendered", () => {
  it("says it is blocked time for the person, with the period and reason", () => {
    renderBlock();
    expect(screen.getByText("Time blocked for Maya")).toBeVisible();
    // The undo button repeats the period in a screen-reader span, so the
    // visible row is the first match.
    expect(screen.getAllByText(TIME_RANGE)[0]).toBeVisible();
    expect(screen.getByText("Walk-in")).toBeVisible();
  });

  it("is not a booking: no link to a booking and no status badge", () => {
    renderBlock();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(STATUS_WORDS)).not.toBeInTheDocument();
  });

  it("uses a dashed outline so it looks unlike a booking row", () => {
    const { container } = renderBlock();
    expect(container.firstElementChild).toHaveClass("border-dashed");
  });

  it("states that customers cannot book it when no reason was given", () => {
    renderBlock({ block: { ...block, reason: null } });
    expect(
      screen.getByText("No reason given. Customers cannot book this time.")
    ).toBeVisible();
  });

  it("offers undo only to owners and admins", () => {
    renderBlock({ canManage: false });
    expect(
      screen.queryByRole("button", { name: UNDO })
    ).not.toBeInTheDocument();
  });
});

describe("a block over several days", () => {
  // Monday 18:00 to Wednesday 09:00 on the business clock.
  const multi: BookingExceptionPublic = {
    ...block,
    starts_at: "2026-11-16T22:00:00Z",
    ends_at: "2026-11-18T13:00:00Z",
  };

  it("shows from the start time on the first day", () => {
    renderBlock({ block: multi, day: "2026-11-16" });
    expect(screen.getByText(FROM_SIX)).toBeVisible();
  });

  it("shows all day on a day in the middle", () => {
    renderBlock({ block: multi, day: "2026-11-17" });
    expect(screen.getByText("All day")).toBeVisible();
  });

  it("shows until the end time on the last day", () => {
    renderBlock({ block: multi, day: "2026-11-18" });
    expect(screen.getByText(UNTIL_NINE)).toBeVisible();
  });
});

describe("undo", () => {
  it("asks first, removes the block and refreshes the agenda", async () => {
    renderBlock();
    fireEvent.click(screen.getByRole("button", { name: UNDO }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Remove this time off?");
    fireEvent.click(screen.getByRole("button", { name: CONFIRM }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(actions.removeTimeOffAction).toHaveBeenCalledTimes(1);
    expect(actions.removeTimeOffAction.mock.calls[0]?.[0]).toBe("sea-salt");
    expect(actions.removeTimeOffAction.mock.calls[0]?.[1]).toBe(LEAVE);
  });

  it("does nothing when the person keeps the block", async () => {
    renderBlock();
    fireEvent.click(screen.getByRole("button", { name: UNDO }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()
    );
    expect(actions.removeTimeOffAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("shows the refusal in the dialog and leaves the block in place", async () => {
    actions.removeTimeOffAction.mockResolvedValue({
      status: "error",
      kind: "not_found",
      message: REFUSED,
      nextStep: "Reload the settings and try again.",
    });
    renderBlock();
    fireEvent.click(screen.getByRole("button", { name: UNDO }));
    fireEvent.click(await screen.findByRole("button", { name: CONFIRM }));

    expect(await screen.findByRole("alert")).toHaveTextContent(REFUSED);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(screen.getByText("Time blocked for Maya")).toBeVisible();
  });
});
