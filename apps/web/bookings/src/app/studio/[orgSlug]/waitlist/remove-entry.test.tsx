import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const removeWaitlistEntryAction = vi.hoisted(() =>
  vi.fn(() => Promise.resolve({ status: "success", message: "Removed." }))
);
vi.mock("./actions", () => ({ removeWaitlistEntryAction }));

import { RemoveWaitlistEntry } from "./remove-entry";

const ENTRY = "55555555-5555-4555-8555-555555555555";
const QUESTION = "Remove Ada from the waitlist? They will not be emailed.";

describe("RemoveWaitlistEntry", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("asks in place first and sends nothing until the second press", () => {
    render(
      <RemoveWaitlistEntry entryId={ENTRY} name="Ada" orgSlug="sea-salt" />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Remove from waitlist" })
    );
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    expect(removeWaitlistEntryAction).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Keep on the waitlist" })
    );
    expect(
      screen.getByRole("button", { name: "Remove from waitlist" })
    ).toBeInTheDocument();
    expect(removeWaitlistEntryAction).not.toHaveBeenCalled();
  });

  it("removes the entry for this business once confirmed", async () => {
    render(
      <RemoveWaitlistEntry entryId={ENTRY} name="Ada" orgSlug="sea-salt" />
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Remove from waitlist" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));

    await waitFor(() =>
      expect(removeWaitlistEntryAction).toHaveBeenCalledWith(
        "sea-salt",
        ENTRY,
        expect.anything(),
        expect.anything()
      )
    );
    expect(await screen.findByText("Removed.")).toBeInTheDocument();
  });
});
