import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ listPeople: vi.fn() }));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/roles-api", () => api);
vi.mock("@/lib/report-error", () => report);
vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error,
}));

const { PeopleSearch, PeopleSection } = await import("./people-section");
const { parsePeopleQuery } = await import("@/lib/people-form");

const PERSON = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  full_name: "",
  email: "ada@example.org",
  status: "inactive",
  is_superuser: true,
  organisations: [],
  role_names: [],
  created_at: "2026-11-01T00:00:00Z",
  last_login_at: null,
};

describe("PeopleSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("falls back to the email when there is no name, and writes the status and superuser flag", async () => {
    api.listPeople.mockResolvedValue({
      count: 1,
      page: 1,
      size: 25,
      data: [PERSON],
    });
    render(
      await PeopleSection({ accessToken: "tok", query: parsePeopleQuery({}) })
    );
    expect(screen.getByRole("link", { name: "ada@example.org" })).toBeTruthy();
    expect(screen.getByText("Superuser")).toBeTruthy();
    expect(screen.getByText("Inactive")).toBeTruthy();
  });

  it("says no people yet when there are none and no filter is set", async () => {
    api.listPeople.mockResolvedValue({ count: 0, page: 1, size: 25, data: [] });
    render(
      await PeopleSection({ accessToken: "tok", query: parsePeopleQuery({}) })
    );
    expect(screen.getByText("No people yet.")).toBeTruthy();
  });

  it("offers a next page link on a page that is not the last", async () => {
    api.listPeople.mockResolvedValue({
      count: 60,
      page: 1,
      size: 25,
      data: [PERSON],
    });
    render(
      await PeopleSection({
        accessToken: "tok",
        query: parsePeopleQuery({ q: "ada" }),
      })
    );
    const next = screen.getByRole("link", { name: "Go to next page" });
    expect(next.getAttribute("href")).toBe("/people?q=ada&page=2");
  });

  it("offers a previous page link on a page after the first", async () => {
    api.listPeople.mockResolvedValue({
      count: 60,
      page: 2,
      size: 25,
      data: [PERSON],
    });
    render(
      await PeopleSection({
        accessToken: "tok",
        query: parsePeopleQuery({ page: "2", status: "active" }),
      })
    );
    const previous = screen.getByRole("link", { name: "Go to previous page" });
    expect(previous.getAttribute("href")).toBe("/people?status=active");
  });

  it("requests the page the reader asked for with the filters", async () => {
    api.listPeople.mockResolvedValue({ count: 0, page: 2, size: 25, data: [] });
    render(
      await PeopleSection({
        accessToken: "tok",
        query: parsePeopleQuery({ page: "2", q: "x", status: "pending" }),
      })
    );
    expect(api.listPeople).toHaveBeenCalledWith("tok", {
      page: 2,
      search: "x",
      size: 25,
      status: "pending",
    });
    expect(screen.getByText("No people match these filters.")).toBeTruthy();
  });

  it("shows a fixed message and reports a server fault", async () => {
    api.listPeople.mockRejectedValue(
      Object.assign(new Error("api"), { status: 500, detail: "x" })
    );
    render(
      await PeopleSection({ accessToken: "tok", query: parsePeopleQuery({}) })
    );
    expect(screen.getByRole("alert").textContent).toBe(
      "This could not be loaded. Reload the page to try again."
    );
    expect(report.reportError).toHaveBeenCalledOnce();
  });
});

describe("PeopleSearch", () => {
  it("keeps the search and the status the reader chose", () => {
    render(
      <PeopleSearch query={parsePeopleQuery({ q: "ada", status: "active" })} />
    );
    expect(screen.getByLabelText("Search")).toHaveProperty("value", "ada");
    expect(screen.getByLabelText("Status")).toHaveProperty("value", "active");
  });
});
