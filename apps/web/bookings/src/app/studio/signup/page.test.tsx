import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiError, session } from "@/test/studio";

const reportError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("@/env", () => ({ env: { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "" } }));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(() => Promise.resolve(session)),
}));
vi.mock("@/lib/business-signup", () => ({ getSignupStatus: vi.fn() }));
vi.mock("@/lib/studio-api", () => ({ listBusinessTemplates: vi.fn() }));
vi.mock("@/app/studio/signup/actions", () => ({
  startBusinessAction: vi.fn(),
}));

import { getSignupStatus } from "@/lib/business-signup";
import { listBusinessTemplates } from "@/lib/studio-api";
import StartBusinessPage from "./page";

const NAILS = {
  key: "nails" as const,
  label: "Nails",
  business_type: "beauty" as const,
  services: [{ name: "Manicure", duration_min: 45, price_minor: 6000 }],
};

beforeEach(() => {
  vi.mocked(getSignupStatus).mockResolvedValue({
    enabled: true,
    trialDays: 30,
  });
  vi.mocked(listBusinessTemplates).mockReset();
  reportError.mockReset();
});

describe("start your business page", () => {
  it("shows the form while self sign-up is on", async () => {
    vi.mocked(listBusinessTemplates).mockResolvedValue([NAILS]);
    render(await StartBusinessPage());

    expect(
      screen.getByRole("heading", { level: 1, name: "Start your business" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Business name")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Beauty" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create my business" })
    ).toBeInTheDocument();
  });

  it("says Barrels sets businesses up while sign-up is off, with no form", async () => {
    vi.mocked(getSignupStatus).mockResolvedValue({
      enabled: false,
      trialDays: 30,
    });
    render(await StartBusinessPage());

    expect(
      screen.getByRole("link", { name: "support@barrels.gd" })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Business name")).not.toBeInTheDocument();
    expect(listBusinessTemplates).not.toHaveBeenCalled();
  });

  it("still offers the form when the templates cannot be read, and reports it", async () => {
    vi.mocked(listBusinessTemplates).mockRejectedValue(apiError(503));
    render(await StartBusinessPage());

    expect(screen.getByLabelText("Business name")).toBeInTheDocument();
    expect(reportError).toHaveBeenCalledWith(
      expect.anything(),
      "bookings-signup-templates"
    );
  });
});
