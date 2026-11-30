import type { BookingCustomerNoteVersion } from "@barrelsgd/api-client";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/studio/[orgSlug]/bookings/[id]/actions", () => ({
  saveCustomerNotesAction: vi.fn(),
}));

import { saveCustomerNotesAction } from "@/app/studio/[orgSlug]/bookings/[id]/actions";
import { CustomerNotes } from "./customer-notes";

const BOOKING = "22222222-2222-4222-8222-222222222222";
const CUSTOMER = "c0ffee00-0000-4000-8000-000000000001";
const UPDATED = /^Updated /u;
const FORMULA = /Formula 6N/u;
const BY_JERIANN = / by Jeriann$/u;
const BY_JERIANN_VERSION = /By Jeriann$/u;
const FORMER = /By a team member$/u;
const MERGED = /Joined from two customer records$/u;

function renderNotes(
  record: {
    staff_notes: string | null;
    updated_at: string | null;
    updated_by_name?: string | null;
  } | null,
  history: BookingCustomerNoteVersion[] | null = []
) {
  return render(
    <CustomerNotes
      bookingId={BOOKING}
      customerId={CUSTOMER}
      customerName="Ada Lovelace"
      history={history}
      orgSlug="sea-salt"
      record={record ? { customer_id: CUSTOMER, ...record } : null}
      timezone="America/Grenada"
    />
  );
}

describe("CustomerNotes", () => {
  beforeEach(() => {
    vi.mocked(saveCustomerNotesAction).mockReset();
  });

  it("shows the notes with their line breaks and when they changed", () => {
    renderNotes({
      staff_notes: "Formula 6N\nLatex allergy",
      updated_at: "2026-11-28T12:00:00Z",
    });
    expect(
      screen.getByRole("heading", { name: "Client notes" })
    ).toBeInTheDocument();
    expect(screen.getByText(FORMULA)).toHaveTextContent(
      "Formula 6N Latex allergy"
    );
    expect(screen.getByText(UPDATED)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit notes" })
    ).toBeInTheDocument();
  });

  it("says there are none yet and offers to add them", () => {
    renderNotes({ staff_notes: null, updated_at: null });
    expect(
      screen.getByText("No notes about this customer yet.")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add notes" })
    ).toBeInTheDocument();
  });

  it("says the notes could not be loaded and offers no editing", () => {
    renderNotes(null);
    expect(
      screen.getByText(
        "The notes could not be loaded. Reload the page to try again."
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("edits in place, keeps the text on a refusal and closes on success", async () => {
    renderNotes({ staff_notes: "Formula 6N", updated_at: null });
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    const field = screen.getByLabelText("Notes about Ada Lovelace");
    expect(field).toHaveValue("Formula 6N");
    fireEvent.change(field, { target: { value: "Formula 7N" } });
    expect(screen.getByText("10 of 2000")).toBeInTheDocument();

    vi.mocked(saveCustomerNotesAction).mockResolvedValueOnce({
      status: "error",
      kind: "unavailable",
      message: "We could not save the notes.",
      nextStep: "Try again in a moment; what you typed is kept.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Save notes" }));
    const alert = await screen.findByRole("alert");
    // Focus moves in an effect after the notice renders, so wait for it.
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getByLabelText("Notes about Ada Lovelace")).toHaveValue(
      "Formula 7N"
    );

    vi.mocked(saveCustomerNotesAction).mockResolvedValueOnce({
      status: "success",
      message: "Notes saved.",
    });
    fireEvent.click(screen.getByRole("button", { name: "Save notes" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Notes saved.");
    expect(screen.queryByLabelText("Notes about Ada Lovelace")).toBeNull();
    // Reopening the editor hides the old notice.
    fireEvent.click(screen.getByRole("button", { name: "Edit notes" }));
    expect(screen.queryByRole("status")).toBeNull();
    const sent = vi.mocked(saveCustomerNotesAction).mock.calls[1]?.[4];
    expect(sent?.get("staffNotes")).toBe("Formula 7N");
  });

  it("names who last saved the notes", () => {
    renderNotes({
      staff_notes: "Formula 6N",
      updated_at: "2026-11-28T12:00:00Z",
      updated_by_name: "Jeriann",
    });
    expect(screen.getByText(BY_JERIANN)).toBeInTheDocument();
  });

  it("lists every version with who saved it, a merge, and a clear", () => {
    renderNotes({ staff_notes: "Latex", updated_at: "2026-11-28T15:00:00Z" }, [
      {
        staff_notes: "Latex",
        source: "edit",
        changed_by_name: "Jeriann",
        changed_at: "2026-11-28T15:00:00Z",
      },
      {
        staff_notes: null,
        source: "edit",
        changed_by_name: null,
        changed_at: "2026-11-28T14:00:00Z",
      },
      {
        staff_notes: "A\n\nB",
        source: "merge",
        changed_by_name: null,
        changed_at: "2026-11-28T13:00:00Z",
      },
    ]);
    const history = screen.getByText("History (3)").closest("details");
    expect(history).not.toBeNull();
    const list = within(history as HTMLElement);
    expect(list.getByText(BY_JERIANN_VERSION)).toBeInTheDocument();
    expect(list.getByText(FORMER)).toBeInTheDocument();
    expect(list.getByText("Notes cleared.")).toBeInTheDocument();
    expect(list.getByText(MERGED)).toBeInTheDocument();
  });

  it("says when the history could not be read, and still shows the notes", () => {
    renderNotes({ staff_notes: "Latex", updated_at: null }, null);
    expect(screen.getByText("Latex")).toBeInTheDocument();
    expect(
      screen.getByText("The history of these notes could not be loaded.")
    ).toBeInTheDocument();
  });
});
