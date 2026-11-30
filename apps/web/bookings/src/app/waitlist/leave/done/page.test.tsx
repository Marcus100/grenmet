import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import LeaveWaitlistDonePage from "./page";

async function outcome(result: string | undefined) {
  const query = result ? { result } : {};
  const page = await LeaveWaitlistDonePage({
    searchParams: Promise.resolve(query),
  });
  return render(page);
}

describe("waitlist leave outcome page (#2161)", () => {
  it("confirms the visitor has left", async () => {
    await outcome("left");
    expect(screen.getByRole("status").textContent).toBe(
      "You have left the waitlist."
    );
  });

  it("gives the same message for an expired, unknown or failed link", async () => {
    await outcome("gone");
    expect(screen.getByRole("alert").textContent).toContain(
      "This link has expired or is not valid, so nothing was changed."
    );
  });

  it("treats a missing result as a failure too", async () => {
    await outcome(undefined);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
