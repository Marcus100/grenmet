import { fireEvent, render, screen } from "@testing-library/react";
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

function renderNotes(
  record: { staff_notes: string | null; updated_at: string | null } | null
) {
  return render(
    <CustomerNotes
      bookingId={BOOKING}
      customerId={CUSTOMER}
      customerName="Ada Lovelace"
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
    expect(await screen.findByRole("alert")).toHaveFocus();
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
});
