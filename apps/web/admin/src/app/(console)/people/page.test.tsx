import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ listPeople: vi.fn() }));
const gate = vi.hoisted(() => ({ requireGate: vi.fn() }));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/roles-api", () => api);
vi.mock("@/lib/staff-gate", () => gate);
vi.mock("@/lib/report-error", () => report);
vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error,
}));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("NEXT_REDIRECT");
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const { default: PeoplePage } = await import("./page");
const { PeopleSection } = await import("@/components/people/people-section");
const { parsePeopleQuery } = await import("@/lib/people-form");

const PATTERN_ADA_LOVELACE = /Ada Lovelace/u;

const ROW_PATTERN_0 = PATTERN_ADA_LOVELACE;

const STAFF = {
  status: "staff",
  accessToken: "tok",
  email: "me@barrels.gd",
  name: "Me",
};

const PERSON = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  full_name: "Ada Lovelace",
  email: "ada@example.org",
  status: "active",
  is_superuser: false,
  organisations: [
    {
      organisation_id: "org-1",
      name: "Grenada Airports Authority",
      membership_role: "member",
      membership_status: "active",
    },
  ],
  role_names: ["console-staff"],
  created_at: "2026-11-01T00:00:00Z",
  last_login_at: null,
};

describe("people page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gate.requireGate.mockResolvedValue(STAFF);
  });

  it("refuses a signed-in account that is not staff", async () => {
    gate.requireGate.mockResolvedValue({
      status: "refused",
      email: "someone@example.com",
    });
    render(await PeoplePage({ searchParams: Promise.resolve({}) }));
    expect(
      screen.getByRole("heading", { name: "Barrels staff only" })
    ).toBeTruthy();
    expect(api.listPeople).not.toHaveBeenCalled();
  });

  it("renders name, email, organisations, roles and status", async () => {
    api.listPeople.mockResolvedValue({
      count: 1,
      page: 1,
      size: 25,
      data: [PERSON],
    });
    render(
      await PeopleSection({
        accessToken: "tok",
        query: parsePeopleQuery({}),
      })
    );
    const link = screen.getByRole("link", { name: "Ada Lovelace" });
    expect(link.getAttribute("href")).toBe(`/people/${PERSON.id}`);
    const row = screen.getByRole("row", { name: ROW_PATTERN_0 });
    expect(row.textContent).toContain("ada@example.org");
    expect(row.textContent).toContain("Grenada Airports Authority");
    expect(row.textContent).toContain("console-staff");
    expect(row.textContent).toContain("Active");
  });

  it("shows the empty state for a search with no matches", async () => {
    api.listPeople.mockResolvedValue({ count: 0, page: 1, size: 25, data: [] });
    render(
      await PeopleSection({
        accessToken: "tok",
        query: parsePeopleQuery({ q: "nobody" }),
      })
    );
    expect(screen.getByText("No people match these filters.")).toBeTruthy();
  });

  it("shows a fixed message when the list cannot be read", async () => {
    api.listPeople.mockRejectedValue(
      Object.assign(new Error("api"), { status: 503, detail: "down" })
    );
    render(
      await PeopleSection({
        accessToken: "tok",
        query: parsePeopleQuery({}),
      })
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "This could not be loaded. Reload the page to try again."
    );
    expect(report.reportError).toHaveBeenCalledOnce();
  });
});
