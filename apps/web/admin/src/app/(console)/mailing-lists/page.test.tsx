import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getMailingList: vi.fn(),
  listMailingLists: vi.fn(),
  listSubscribers: vi.fn(),
}));
const gate = vi.hoisted(() => ({ requireGate: vi.fn() }));
const report = vi.hoisted(() => ({ reportError: vi.fn() }));

vi.mock("@/lib/mailing-lists-api", () => api);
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

const { default: MailingListsPage } = await import("./page");
const { MailingListsSection, SubscribersSection } = await import(
  "@/components/mailing-lists/mailing-list-sections"
);
const { parseSubscriberQuery, parseListKey, subscribersHref } = await import(
  "@/lib/mailing-list-form"
);

const AUTOMOTIVE = /Automotive/u;
const OWNER_ADDRESS = /owner@example\.org/u;

const STAFF = {
  status: "staff",
  accessToken: "tok",
  email: "me@barrels.gd",
  name: "Me",
};

describe("mailing lists", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gate.requireGate.mockResolvedValue(STAFF);
  });

  it("refuses a signed-in account that is not staff", async () => {
    gate.requireGate.mockResolvedValue({
      status: "refused",
      email: "someone@example.com",
    });
    render(await MailingListsPage());
    expect(
      screen.getByRole("heading", { name: "Barrels staff only" })
    ).toBeTruthy();
    expect(api.listMailingLists).not.toHaveBeenCalled();
  });

  it("shows each list with its counts, empty lists included", async () => {
    api.listMailingLists.mockResolvedValue({
      lists: [
        {
          list_key: "app-open-automotive",
          name: "Automotive",
          pending: 1,
          confirmed: 2,
          unsubscribed: 3,
        },
        {
          list_key: "signal",
          name: "Grenada Signal",
          pending: 0,
          confirmed: 0,
          unsubscribed: 0,
        },
      ],
    });
    render(await MailingListsSection({ accessToken: "tok" }));
    const link = screen.getByRole("link", { name: "Automotive" });
    expect(link.getAttribute("href")).toBe(
      "/mailing-lists/app-open-automotive"
    );
    const row = screen.getByRole("row", { name: AUTOMOTIVE });
    expect(row.textContent).toContain("2");
    expect(row.textContent).toContain("3");
    expect(screen.getByRole("link", { name: "Grenada Signal" })).toBeTruthy();
  });

  it("lists the people and shows no address for an unsubscribed row", async () => {
    api.listSubscribers.mockResolvedValue({
      count: 2,
      page: 1,
      size: 50,
      total_pages: 1,
      data: [
        {
          id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
          email: "owner@example.org",
          status: "confirmed",
          requested_at: "2026-12-01T10:00:00Z",
          confirmed_at: "2026-12-01T10:05:00Z",
          unsubscribed_at: null,
        },
        {
          id: "8c9e6679-7425-40de-944b-e07fc1f90ae7",
          email: null,
          status: "unsubscribed",
          requested_at: "2026-12-01T10:00:00Z",
          confirmed_at: null,
          unsubscribed_at: "2026-12-02T10:00:00Z",
        },
      ],
    });
    render(
      await SubscribersSection({
        accessToken: "tok",
        listKey: "app-open-automotive",
        query: parseSubscriberQuery({}),
      })
    );
    const row = screen.getByRole("row", { name: OWNER_ADDRESS });
    expect(row.textContent).toContain("Confirmed");
    expect(screen.getByText("Address removed")).toBeTruthy();
  });

  it("shows the empty state for a list nobody signed up to", async () => {
    api.listSubscribers.mockResolvedValue({
      count: 0,
      page: 1,
      size: 50,
      total_pages: 1,
      data: [],
    });
    render(
      await SubscribersSection({
        accessToken: "tok",
        listKey: "signal",
        query: parseSubscriberQuery({}),
      })
    );
    expect(
      screen.getByText("Nobody has signed up to this list yet.")
    ).toBeTruthy();
  });

  it("shows a fixed message when the API refuses", async () => {
    api.listMailingLists.mockRejectedValue(
      Object.assign(new Error("api"), { status: 503, detail: "down" })
    );
    render(await MailingListsSection({ accessToken: "tok" }));
    expect(screen.getByRole("alert").textContent).toBe(
      "This could not be loaded. Reload the page to try again."
    );
  });

  it("parses keys and queries safely", () => {
    expect(parseListKey("app-open-automotive")).toBe("app-open-automotive");
    expect(parseListKey("../etc")).toBeUndefined();
    expect(parseSubscriberQuery({ page: "-2", status: "bogus" })).toEqual({
      page: 1,
      status: undefined,
    });
    expect(subscribersHref("signal", { page: 1, status: "confirmed" }, 2)).toBe(
      "/mailing-lists/signal?status=confirmed&page=2"
    );
  });
});
