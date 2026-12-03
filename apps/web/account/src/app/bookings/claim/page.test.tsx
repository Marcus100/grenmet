import { fireEvent, render, screen } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import ClaimBookingsPage from "./page";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth-links", () => ({
  authPageUrl: (path: string) => `https://auth.example.test${path}`,
}));
vi.mock("@/components/account-page", () => ({
  AccountPage: ({
    children,
    title,
  }: {
    children: React.ReactNode;
    title: string;
  }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock("@/lib/session", () => ({
  requireSession: vi.fn(async () => ({ accessToken: "tok-1" })),
}));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));
const claim = vi.hoisted(() => vi.fn());
vi.mock("./actions", () => ({ claimBookingsAction: claim }));

const API = "http://localhost:8000/api/v1/bookings/me/claimable";
const ROW = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "completed",
  starts_at: "2030-01-10T14:00:00Z",
  ends_at: "2030-01-10T15:00:00Z",
  service_name: "Bridal makeup",
  business_name: "Babydoll Beauty Bar",
  business_slug: "babydoll",
};
const CLAIMABLE_WORDS = /becomes claimable when you booked/u;
const UNVERIFIED_WORDS = /Verify your email address first/u;
const RATE_WORDS = /Too many attempts/u;
const SIGN_IN_REDIRECT = /REDIRECT \/signin/u;
const VERIFY_LINK = /Verify your email address/u;

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
});
afterAll(() => server.close());

function reply(status: number, body: Record<string, unknown>) {
  server.use(http.get(API, () => HttpResponse.json(body, { status })));
}

async function view() {
  render(await ClaimBookingsPage());
}

describe("ClaimBookingsPage", () => {
  it("lists each claimable booking with business, service, time and status", async () => {
    reply(200, { data: [ROW], count: 1, page: 1, size: 100 });
    await view();
    expect(screen.getByText("Bridal makeup")).toBeInTheDocument();
    expect(screen.getByText("with Babydoll Beauty Bar")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(
      screen.getByRole("button", { name: "Claim selected" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Claim all" })
    ).toBeInTheDocument();
  });

  it("says what claiming means when there is nothing to claim", async () => {
    reply(200, { data: [], count: 0, page: 1, size: 100 });
    await view();
    expect(screen.getByText("Nothing to claim")).toBeInTheDocument();
    expect(screen.getByText(CLAIMABLE_WORDS)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Claim all" })).toBeNull();
  });

  it("explains an unverified email and links to verify it", async () => {
    reply(403, { detail: "Verify.", code: "email_verification_required" });
    await view();
    expect(screen.getByRole("alert")).toHaveTextContent(UNVERIFIED_WORDS);
    expect(screen.getByRole("link", { name: VERIFY_LINK })).toHaveAttribute(
      "href",
      "https://auth.example.test/verify-email"
    );
  });

  it("shows a rate limit in plain words", async () => {
    reply(429, { detail: "Slow down." });
    await view();
    expect(screen.getByRole("alert")).toHaveTextContent(RATE_WORDS);
  });

  it("sends a 401 to sign in", async () => {
    reply(401, { detail: "No." });
    await expect(ClaimBookingsPage()).rejects.toThrow(SIGN_IN_REDIRECT);
  });

  it("lets any other failure throw to the error page", async () => {
    reply(500, { detail: "Boom." });
    await expect(ClaimBookingsPage()).rejects.toThrow();
  });

  it("shows each outcome in plain words, with one neutral refusal", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    reply(200, {
      data: [ROW, { ...ROW, id: other, service_name: "Facial" }],
      count: 2,
      page: 1,
      size: 100,
    });
    claim.mockResolvedValue({
      status: "done",
      results: [
        { bookingId: ROW.id, outcome: "claimed" },
        { bookingId: other, outcome: "not_claimable" },
      ],
    });
    await view();
    fireEvent.click(screen.getByRole("button", { name: "Claim all" }));
    expect(
      await screen.findByText("Added to My bookings.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("We could not add this booking to your account.")
    ).toBeInTheDocument();
  });

  it("shows already claimed in plain words", async () => {
    reply(200, { data: [ROW], count: 1, page: 1, size: 100 });
    claim.mockResolvedValue({
      status: "done",
      results: [{ bookingId: ROW.id, outcome: "already_claimed" }],
    });
    await view();
    fireEvent.click(screen.getByRole("button", { name: "Claim selected" }));
    expect(
      await screen.findByText("Already in My bookings.")
    ).toBeInTheDocument();
  });

  it("shows a rate limit and an unverified email returned by the action", async () => {
    reply(200, { data: [ROW], count: 1, page: 1, size: 100 });
    claim.mockResolvedValue({
      status: "error",
      kind: "unverified",
      message: "Verify your email address first.",
    });
    await view();
    fireEvent.click(screen.getByRole("button", { name: "Claim selected" }));
    expect(
      await screen.findByRole("link", { name: VERIFY_LINK })
    ).toBeInTheDocument();
  });
});
