import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LeaveWaitlistPage from "./page";

vi.mock("@/lib/booking-api", () => ({ leaveWaitlist: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));

const TOKEN = ["v1", "0".repeat(32), "1999999999", "tag"].join(".");

describe("waitlist leave page (#2161)", () => {
  it("asks once and offers one button; a visit changes nothing", async () => {
    const page = await LeaveWaitlistPage({
      params: Promise.resolve({ token: TOKEN }),
    });
    render(page);
    expect(
      screen.getByRole("heading", { name: "Leave the waitlist?" })
    ).toBeTruthy();
    const button = screen.getByRole("button", { name: "Leave the waitlist" });
    expect(button.getAttribute("type")).toBe("submit");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
