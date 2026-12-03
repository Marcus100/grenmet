import { fireEvent, render, screen } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { redirect } from "next/navigation";
import { renderToString } from "react-dom/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { ClaimForm } from "./claim-form";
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
  status: "completed" as const,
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
const ROW_NAME = /Bridal makeup/u;
const TWO_ADDED = /2 bookings were added/u;
const ONE_ADDED = /1 booking was added/u;
const VERIFY_LINK = /Verify your email address/u;

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.clearAllMocks();
  claim.mockReset();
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
    expect(redirect).toHaveBeenCalledWith(
      "/signin?sign_in=expired&returnTo=%2Fbookings%2Fclaim"
    );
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

  it("keeps the outcome out of the checkbox name and announces one summary", async () => {
    reply(200, { data: [ROW], count: 1, page: 1, size: 100 });
    claim.mockResolvedValue({
      status: "done",
      results: [{ bookingId: ROW.id, outcome: "claimed" }],
    });
    await view();
    expect(screen.getByRole("checkbox", { name: ROW_NAME })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Claim all" }));
    await screen.findByText("Added to My bookings.");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 booking was added to My bookings."
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("unticks and disables settled and refused rows so a resubmit skips them", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    const third = "33333333-3333-4333-8333-333333333333";
    reply(200, {
      data: [ROW, { ...ROW, id: other }, { ...ROW, id: third }],
      count: 3,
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
    fireEvent.click(screen.getByRole("button", { name: "Claim selected" }));
    await screen.findByText("Added to My bookings.");
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toBeChecked();
    const form = boxes[0]?.closest("form") as HTMLFormElement;
    const data = new FormData(form);
    expect(data.getAll("booking_id")).toEqual([third]);
    expect(data.getAll("all_booking_id")).toEqual([third]);
  });

  it("keeps an untick across the action", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    reply(200, {
      data: [ROW, { ...ROW, id: other }],
      count: 2,
      page: 1,
      size: 100,
    });
    claim.mockResolvedValue({
      status: "error",
      kind: "rate_limited",
      message: "Too many attempts. Wait a minute and try again.",
    });
    await view();
    fireEvent.click(screen.getAllByRole("checkbox")[1] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Claim selected" }));
    await screen.findByRole("alert");
    expect(screen.getAllByRole("checkbox")[1]).not.toBeChecked();
  });

  it("notes when the list is cut at 100", async () => {
    reply(200, { data: [ROW], count: 150, page: 1, size: 100 });
    await view();
    expect(
      screen.getByText(
        "Showing the first 100. Claim these, then come back for the rest."
      )
    ).toBeInTheDocument();
  });

  it("disables both buttons while a claim is pending", async () => {
    reply(200, { data: [ROW], count: 1, page: 1, size: 100 });
    let finish: (state: unknown) => void = () => undefined;
    claim.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    await view();
    fireEvent.click(screen.getByRole("button", { name: "Claim all" }));
    expect(
      await screen.findByRole("button", { name: "Claiming…" })
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Claim all" })).toBeDisabled();
    finish({ status: "idle" });
    await screen.findByRole("button", { name: "Claim selected" });
  });

  it("links to sign in again when the action says the sign-in ended", async () => {
    reply(200, { data: [ROW], count: 1, page: 1, size: 100 });
    claim.mockResolvedValue({
      status: "error",
      kind: "sign_in",
      message: "Your sign-in has ended.",
      signInUrl: "/signin?returnTo=%2Fbookings%2Fclaim",
    });
    await view();
    fireEvent.click(screen.getByRole("button", { name: "Claim all" }));
    const link = await screen.findByRole("link", { name: "Sign in again" });
    expect(link).toHaveAttribute(
      "href",
      "/signin?returnTo=%2Fbookings%2Fclaim"
    );
  });
});

describe("ClaimForm across submits", () => {
  const A = ROW.id;
  const B = "22222222-2222-4222-8222-222222222222";
  const props = {
    bookings: [ROW, { ...ROW, id: B, service_name: "Facial" }],
    total: 2,
    verifyEmailUrl: "https://a.test",
  };

  it("keeps a claimed row settled after a second submit and counts both", async () => {
    claim
      .mockResolvedValueOnce({
        status: "done",
        results: [{ bookingId: A, outcome: "claimed" }],
      })
      .mockResolvedValueOnce({
        status: "done",
        results: [{ bookingId: B, outcome: "claimed" }],
      });
    render(<ClaimForm {...props} />);
    fireEvent.click(screen.getAllByRole("checkbox")[1] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Claim selected" }));
    await screen.findByText("Added to My bookings.");
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Claim selected" }));
    await screen.findByText(TWO_ADDED);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getAllByText("Added to My bookings.")).toHaveLength(2);
  });

  it("keeps settled rows settled when a later submit errors", async () => {
    claim
      .mockResolvedValueOnce({
        status: "done",
        results: [{ bookingId: A, outcome: "claimed" }],
      })
      .mockResolvedValueOnce({
        status: "error",
        kind: "rate_limited",
        message: "Too many attempts. Wait a minute and try again.",
      });
    const { container } = render(<ClaimForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Claim all" }));
    await screen.findByText(ONE_ADDED);
    fireEvent.click(screen.getByRole("button", { name: "Claim all" }));
    await screen.findByRole("alert");
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    const data = new FormData(
      container.querySelector("form") as HTMLFormElement
    );
    expect(data.getAll("all_booking_id")).toEqual([B]);
    expect(screen.getByRole("status")).toHaveTextContent("1 booking was added");
  });
});

describe("ClaimForm time display", () => {
  const props = { bookings: [ROW], total: 1, verifyEmailUrl: "https://a.test" };

  it("labels the time as UTC before the browser has loaded", () => {
    const html = renderToString(<ClaimForm {...props} />);
    expect(html).toContain("2:00 pm UTC to 3:00 pm UTC");
  });

  it("shows the viewer's own zone once loaded", () => {
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({
        timeZone: "America/Grenada",
      } as Intl.ResolvedDateTimeFormatOptions);
    render(<ClaimForm {...props} />);
    spy.mockRestore();
    expect(screen.getByText("10:00 am to 11:00 am")).toBeInTheDocument();
  });
});
