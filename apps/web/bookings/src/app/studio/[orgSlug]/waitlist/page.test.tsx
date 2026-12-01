import type { BookingWaitlistEntry } from "@barrelsgd/api-client";
import { cleanup, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORG_ID, session } from "@/test/studio";

vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(() => Promise.resolve(session)),
}));
vi.mock("@/lib/studio-api", () => ({
  findOrganisation: vi.fn(),
  getBusinessTimezone: vi.fn(),
  listProviders: vi.fn(),
  listServices: vi.fn(),
  listWaitlist: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));
// The row's remove control is a client component with its own tests.
vi.mock("./remove-entry", () => ({
  RemoveWaitlistEntry: ({ name }: { name: string }) => (
    <button type="button">Remove {name}</button>
  ),
}));

import {
  findOrganisation,
  getBusinessTimezone,
  listProviders,
  listServices,
  listWaitlist,
} from "@/lib/studio-api";
import WaitlistPage from "./page";

const SERVICE_ID = "44444444-4444-4444-8444-444444444444";
const TWO_NOTICES = /2 notices queued/u;
const OWNER_NOTE = /Ask an owner or admin to remove someone/u;
const ANY_REMOVE = /Remove/u;
const CAPPED = /Only the first 10,000 people/u;
const DAY = "2027-01-05";
const params = Promise.resolve({ orgSlug: "sea-salt" });
const noQuery = Promise.resolve({});

function entry(
  overrides: Partial<BookingWaitlistEntry> = {}
): BookingWaitlistEntry {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    status: "active",
    customer_name: "Ada Lovelace",
    customer_email: "ada@example.com",
    customer_phone: null,
    wanted_on: DAY,
    window: "morning",
    provider_id: null,
    notify_count: 2,
    notified_at: "2027-01-04T14:00:00Z",
    created_at: "2027-01-03T14:00:00Z",
    expires_at: "2027-01-06T04:00:00Z",
    closed_at: null,
    ...overrides,
  };
}

function givenRole(role: "owner" | "admin" | "member") {
  vi.mocked(findOrganisation).mockResolvedValue({
    id: ORG_ID,
    name: "Sea Salt",
    slug: "sea-salt",
    role,
  } as Awaited<ReturnType<typeof findOrganisation>>);
}

function givenList(enabled: boolean, entries: BookingWaitlistEntry[]) {
  vi.mocked(listServices).mockResolvedValue([
    { id: SERVICE_ID, name: "Cut and finish" },
  ] as Awaited<ReturnType<typeof listServices>>);
  vi.mocked(getBusinessTimezone).mockResolvedValue("America/Grenada");
  vi.mocked(listProviders).mockResolvedValue([]);
  vi.mocked(listWaitlist).mockResolvedValue({
    enabled,
    entries,
    truncated: false,
  });
}

async function renderPage(query: Promise<Record<string, string>> = noQuery) {
  const ui = await WaitlistPage({ params, searchParams: query });
  return render(ui);
}

describe("Studio waitlist page", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("lists each entry with its status and notices, and lets an owner remove an active one", async () => {
    givenRole("owner");
    givenList(true, [entry()]);
    await renderPage();

    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Ada Lovelace")).toBeInTheDocument();
    expect(within(row).getByText("Waiting")).toBeInTheDocument();
    expect(within(row).getByText(TWO_NOTICES)).toBeInTheDocument();
    expect(
      within(row).getByRole("button", { name: "Remove Ada Lovelace" })
    ).toBeInTheDocument();
    expect(screen.getByText("The waitlist is on.")).toBeInTheDocument();
  });

  it("keeps a member read-only: the entries show, no remove control", async () => {
    givenRole("member");
    givenList(true, [entry()]);
    await renderPage();

    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: ANY_REMOVE })
    ).not.toBeInTheDocument();
    expect(screen.getByText(OWNER_NOTE)).toBeInTheDocument();
  });

  it("does not offer remove for an entry that has already closed", async () => {
    givenRole("admin");
    givenList(true, [
      entry({ status: "booked", closed_at: "2027-01-04T10:00:00Z" }),
    ]);
    await renderPage();

    expect(screen.getByText("Booked")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: ANY_REMOVE })
    ).not.toBeInTheDocument();
  });

  it("shows an empty state, and says when the switch is off", async () => {
    givenRole("owner");
    givenList(false, []);
    await renderPage();

    expect(
      screen.getByText("Nobody is waiting for this day.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("The waitlist is off, so nobody can join it right now.")
    ).toBeInTheDocument();
  });

  it("reads the service and day from the link", async () => {
    givenRole("owner");
    givenList(true, []);
    await renderPage(Promise.resolve({ service: SERVICE_ID, date: DAY }));

    expect(listWaitlist).toHaveBeenCalledWith("tok", ORG_ID, {
      serviceId: SERVICE_ID,
      wantedOn: DAY,
    });
  });

  it("asks for a service first when the business has none", async () => {
    givenRole("owner");
    vi.mocked(listServices).mockResolvedValue([]);
    vi.mocked(getBusinessTimezone).mockResolvedValue("America/Grenada");
    vi.mocked(listProviders).mockResolvedValue([]);
    await renderPage();

    expect(screen.getByText("No services yet")).toBeInTheDocument();
    expect(listWaitlist).not.toHaveBeenCalled();
  });
  it("says the list is capped, with the cap's own number", async () => {
    givenRole("owner");
    givenList(true, [entry()]);
    vi.mocked(listWaitlist).mockResolvedValue({
      enabled: true,
      entries: [entry()],
      truncated: true,
    });
    await renderPage();
    expect(screen.getByText(CAPPED)).toBeInTheDocument();
  });
});
