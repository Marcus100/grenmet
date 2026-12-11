// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VanApp } from "@/components/van-app";
import { BUSINESS_STORAGE_KEY, SESSION_STORAGE_KEY } from "@/lib/session";
import { countCalls, json, loginBody, routeFetch } from "@/test/van-fetch";

vi.mock("@/env", () => ({
  env: {
    SITE_URL: "https://salesbus.barrels.gd",
    API_URL: "https://api.example.test",
  },
}));

const BASE = "/api/v1/commerce/org/salesbus";
const ORGS = "GET /api/v1/commerce/me/organisations";
const PRODUCTS = "GET /api/v1/commerce/org/products";
const ROUTES = `GET ${BASE}/routes`;
const CREATE_ROUTE = `POST ${BASE}/routes`;
const RUNS = `GET ${BASE}/runs`;
const START = `POST ${BASE}/runs`;
const REFRESH = "POST /api/v1/auth/sessions/refresh";
const AUTH_START = "POST /api/v1/auth/apps/salesbus/email-code/start";
const AUTH_VERIFY = "POST /api/v1/auth/apps/salesbus/email-code/verify";

const RE_HARBOUR_DISTRIBUTORS = /Harbour Distributors/u;
const RE_CORNER_SHOP = /Corner Shop/u;
const RE_BAY_MART = /Bay Mart/u;
const RE_AUTHENTICATOR = /Authenticator code/u;
const RE_AUTHENTICATOR_PROMPT =
  /code from your authenticator app \(or a recovery code\)/u;
const RE_HILL_SHOP = /Hill Shop/u;
const RE_ALREADY_SAVED_BY_SOMEONE_ELSE = /already saved by someone else/u;
const RE_NO_ROUTES_YET = /No routes yet/u;
const RE_STOPS_ONE_PER_LINE = /Stops, one per line/u;
const RE_NO_CONNECTION_WHAT_YOU_HAVE_EN =
  /No connection\. What you have entered/u;

const SHOP = {
  id: "2c4e6a8b-1d3f-4a5b-9c7d-0e2f4a6b8c1d",
  name: "Harbour Distributors",
  role: "owner",
};
const MILK = "9f1e2d3c-4b5a-4698-8a7b-6c5d4e3f2a1b";
const RUN_ID = "3d5f7a9b-2e4c-4b6d-8f1a-0c2e4a6b8d1f";
const ROUTE_ID = "4e6a8b1c-3f5d-4c7e-9a2b-1d3f5a7c9e2a";
const STOPS = ["Corner Shop", "Bay Mart", "Hill Shop"].map((label, index) => ({
  id: `5f7a9b2c-4a6e-4d8f-8b3c-2e4a6b8d0f1${index}`,
  position: index + 1,
  label,
  contact_id: null,
}));
const ROUTE = {
  id: ROUTE_ID,
  name: "North run",
  stops: STOPS,
  created_at: "2026-12-01T00:00:00Z",
};
const RUN = {
  id: RUN_ID,
  route_id: ROUTE_ID,
  route_name: "North run",
  run_date: "2026-12-05",
  driver_user_id: null,
  started_at: "2026-12-05T13:00:00Z",
  stops: STOPS,
  visited_stop_ids: [],
};
const PRODUCT_PAGE = {
  data: [
    {
      id: MILK,
      name: "Milk 1L",
      base_unit: "each",
      zero_rated: false,
      favourite_position: null,
      current_price: {
        id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
        product_id: MILK,
        amount_minor: 1250,
        currency: "XCD",
        effective_from: "2026-12-01T00:00:00Z",
        created_at: "2026-12-01T00:00:00Z",
      },
      created_at: "2026-12-01T00:00:00Z",
    },
  ],
  count: 1,
  page: 1,
  size: 100,
};

function page<T>(data: T[]) {
  return { data, count: data.length, page: 1, size: 100 };
}

function visitFrom(body: Record<string, unknown>) {
  const lines =
    (body.lines as
      | { quantity: number; unit_price_minor: number }[]
      | undefined) ?? [];
  return {
    id: body.id,
    run_id: RUN_ID,
    stop_id: body.stop_id,
    outcome: body.outcome,
    arrived_at: body.arrived_at,
    lines: lines.map((line) => ({
      ...line,
      unit_id: null,
      units_per_unit: 1,
      line_total_minor: line.quantity * line.unit_price_minor,
    })),
    cash_collected_minor: body.cash_collected_minor ?? null,
    note: body.note ?? null,
    skip_reason: body.skip_reason ?? null,
    recorded_by: null,
    created_at: "2026-12-05T14:00:00Z",
  };
}

function signInAlready() {
  window.sessionStorage.setItem(SESSION_STORAGE_KEY, "s-1");
  window.sessionStorage.setItem(BUSINESS_STORAGE_KEY, SHOP.id);
}

const SIGNED_IN_ROUTES = {
  [REFRESH]: () => json(200, loginBody({ sessionToken: "s-2" })),
  [ORGS]: () => json(200, [SHOP]),
  [PRODUCTS]: () => json(200, PRODUCT_PAGE),
  [ROUTES]: () => json(200, page([ROUTE])),
};

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("Salesbus sign-in", () => {
  it("shows sign-in first and keeps everything out of localStorage and IndexedDB", async () => {
    const spy = routeFetch({
      [AUTH_START]: () => json(200, { ok: true }),
      [AUTH_VERIFY]: () => json(200, loginBody({ sessionToken: "s-9" })),
      [ORGS]: () => json(200, [SHOP]),
      [PRODUCTS]: () => json(200, PRODUCT_PAGE),
      [ROUTES]: () => json(200, page([ROUTE])),
      [RUNS]: () => json(200, page([])),
    });
    render(<VanApp />);
    expect(
      await screen.findByRole("heading", { name: "Sign in to Salesbus" })
    ).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "driver@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code from the email"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    fireEvent.click(
      await screen.findByRole("button", { name: RE_HARBOUR_DISTRIBUTORS })
    );

    expect(await screen.findByText("North run")).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect("indexedDB" in window).toBe(false);
  });
});

describe("Salesbus two-step sign-in", () => {
  it("asks for the authenticator code, and focuses it, when the server says it is missing", async () => {
    routeFetch({
      [AUTH_START]: () => json(200, { ok: true }),
      [AUTH_VERIFY]: () =>
        json(400, {
          detail: "Two-factor authentication code required or invalid",
        }),
    });
    render(<VanApp />);
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "driver@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code from the email"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      RE_AUTHENTICATOR_PROMPT
    );
    expect(screen.getByLabelText(RE_AUTHENTICATOR)).toHaveFocus();
  });

  it("sends the authenticator code with the emailed code when one is typed", async () => {
    const spy = routeFetch({
      [AUTH_START]: () => json(200, { ok: true }),
      [AUTH_VERIFY]: () => json(200, loginBody({ sessionToken: "s-9" })),
      [ORGS]: () => json(200, [SHOP]),
    });
    render(<VanApp />);
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "driver@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code from the email"), {
      target: { value: "123456" },
    });
    fireEvent.change(screen.getByLabelText(RE_AUTHENTICATOR), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("button", { name: RE_HARBOUR_DISTRIBUTORS });
    const verify = spy.mock.calls.find(([request]) =>
      request.url.endsWith("/apps/salesbus/email-code/verify")
    )?.[0];
    expect(await verify?.clone().json()).toEqual({
      email: "driver@example.test",
      code: "123456",
      totp_code: "654321",
    });
  });
});

describe("Salesbus no-access sign-in", () => {
  it("says the account has no access yet when the server refuses the sign-in", async () => {
    routeFetch({
      [AUTH_START]: () => json(200, { ok: true }),
      [AUTH_VERIFY]: () => json(403, { detail: "No access to this app" }),
    });
    render(<VanApp />);
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "driver@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("Code from the email"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "doesn't have access to Salesbus yet"
    );
  });
});

describe("Salesbus day", () => {
  it("completes three stops and shows the end-of-day totals the API returns", async () => {
    signInAlready();
    const visits: Record<string, unknown>[] = [];
    let started = false;
    const spy = routeFetch({
      ...SIGNED_IN_ROUTES,
      [RUNS]: () => json(200, page(started ? [RUN] : [])),
      [START]: () => {
        started = true;
        return json(201, RUN);
      },
      [`GET ${BASE}/runs/${RUN_ID}/visits`]: () =>
        json(200, visits.map(visitFrom)),
      [`POST ${BASE}/runs/${RUN_ID}/visits`]: async (request) => {
        const body = (await request.json()) as Record<string, unknown>;
        visits.push(body);
        return json(201, visitFrom(body));
      },
      [`GET ${BASE}/runs/${RUN_ID}/summary`]: () =>
        json(200, {
          run_id: RUN_ID,
          run_date: "2026-12-05",
          currency: "XCD",
          stops_total: 3,
          visited_count: 2,
          skipped_count: 1,
          sales_total_minor: 3750,
          cash_collected_minor: 3000,
          products: [
            {
              product_id: MILK,
              product_name: "Milk 1L",
              base_quantity: 3,
              amount_minor: 3750,
            },
          ],
        }),
    });
    render(<VanApp />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Start today's run" })
    );
    // Stop 1: two milks, cash 25.
    fireEvent.click(
      await screen.findByRole("button", { name: RE_CORNER_SHOP })
    );
    const more = screen.getByRole("button", { name: "One more Milk 1L" });
    fireEvent.click(more);
    fireEvent.click(more);
    fireEvent.change(screen.getByLabelText("Cash collected (XCD)"), {
      target: { value: "25" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save stop" }));
    // Stop 2: one milk, cash 5.
    fireEvent.click(await screen.findByRole("button", { name: RE_BAY_MART }));
    fireEvent.click(screen.getByRole("button", { name: "One more Milk 1L" }));
    fireEvent.change(screen.getByLabelText("Cash collected (XCD)"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save stop" }));
    // Stop 3: skipped.
    fireEvent.click(await screen.findByRole("button", { name: RE_HILL_SHOP }));
    fireEvent.click(screen.getByRole("button", { name: "Skip stop" }));
    fireEvent.change(screen.getByLabelText("Why is this stop skipped?"), {
      target: { value: "shut" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm skip" }));

    const corner = await screen.findByRole("button", { name: RE_CORNER_SHOP });
    await waitFor(() =>
      expect(within(corner).getByText("Done")).toBeInTheDocument()
    );
    expect(
      within(screen.getByRole("button", { name: RE_HILL_SHOP })).getByText(
        "Skipped"
      )
    ).toBeInTheDocument();
    expect(countCalls(spy, `POST ${BASE}/runs/${RUN_ID}/visits`)).toBe(3);

    fireEvent.click(
      screen.getByRole("button", { name: "See the day's totals" })
    );
    // The page shows the server's numbers (the heading button is the same name).
    expect(
      await screen.findByText("XCD 37.50", { selector: "dd" })
    ).toBeInTheDocument();
    expect(screen.getByText("XCD 30.00")).toBeInTheDocument();
    expect(screen.getByText("Milk 1L × 3")).toBeInTheDocument();
    expect(visits[0]).toMatchObject({
      outcome: "visited",
      cash_collected_minor: 2500,
      lines: [{ product_id: MILK, quantity: 2, unit_price_minor: 1250 }],
    });
  });

  it("records a stop once when Save is tapped twice, and keeps the id for a retry", async () => {
    signInAlready();
    const bodies: Record<string, unknown>[] = [];
    const gate: { open: (() => void) | null } = { open: null };
    routeFetch({
      ...SIGNED_IN_ROUTES,
      [RUNS]: () => json(200, page([RUN])),
      [`GET ${BASE}/runs/${RUN_ID}/visits`]: () => json(200, []),
      [`POST ${BASE}/runs/${RUN_ID}/visits`]: async (request) => {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        if (bodies.length === 1) {
          // The first send never answers until released: the person taps again.
          await new Promise<void>((resolve) => {
            gate.open = resolve;
          });
          return json(201, visitFrom(body));
        }
        return json(201, visitFrom(body));
      },
    });
    render(<VanApp />);

    fireEvent.click(
      await screen.findByRole("button", { name: RE_CORNER_SHOP })
    );
    fireEvent.change(screen.getByLabelText("Cash collected (XCD)"), {
      target: { value: "10" },
    });
    const save = screen.getByRole("button", { name: "Save stop" });
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.click(save);

    await waitFor(() => expect(bodies).toHaveLength(1));
    gate.open?.();
    expect(
      await screen.findByRole("button", { name: RE_CORNER_SHOP })
    ).toBeDisabled();
    expect(bodies).toHaveLength(1);
  });

  it("keeps the entries and resends the same visit id after a lost connection", async () => {
    signInAlready();
    const ids: unknown[] = [];
    let attempts = 0;
    routeFetch({
      ...SIGNED_IN_ROUTES,
      [RUNS]: () => json(200, page([RUN])),
      [`GET ${BASE}/runs/${RUN_ID}/visits`]: () => json(200, []),
      [`POST ${BASE}/runs/${RUN_ID}/visits`]: async (request) => {
        const body = (await request.json()) as Record<string, unknown>;
        ids.push(body.id);
        attempts += 1;
        if (attempts === 1) {
          throw new TypeError("Failed to fetch");
        }
        return json(201, visitFrom(body));
      },
    });
    render(<VanApp />);

    fireEvent.click(
      await screen.findByRole("button", { name: RE_CORNER_SHOP })
    );
    fireEvent.change(screen.getByLabelText("Cash collected (XCD)"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save stop" }));

    expect(
      await screen.findByText("No connection. Check the signal and try again.")
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Cash collected (XCD)")).toHaveValue("10");
    fireEvent.click(screen.getByRole("button", { name: "Save stop" }));

    expect(
      await screen.findByRole("button", { name: RE_CORNER_SHOP })
    ).toBeDisabled();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it("says a stop was already recorded when the server answers 409", async () => {
    signInAlready();
    routeFetch({
      ...SIGNED_IN_ROUTES,
      [RUNS]: () => json(200, page([RUN])),
      [`GET ${BASE}/runs/${RUN_ID}/visits`]: () => json(200, []),
      [`POST ${BASE}/runs/${RUN_ID}/visits`]: () =>
        json(409, { detail: "already" }),
    });
    render(<VanApp />);

    fireEvent.click(
      await screen.findByRole("button", { name: RE_CORNER_SHOP })
    );
    fireEvent.change(screen.getByLabelText("Cash collected (XCD)"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save stop" }));

    expect(
      await screen.findByText(RE_ALREADY_SAVED_BY_SOMEONE_ELSE)
    ).toBeInTheDocument();
  });

  it("refuses an empty stop before calling the server", async () => {
    signInAlready();
    const spy = routeFetch({
      ...SIGNED_IN_ROUTES,
      [RUNS]: () => json(200, page([RUN])),
      [`GET ${BASE}/runs/${RUN_ID}/visits`]: () => json(200, []),
    });
    render(<VanApp />);

    fireEvent.click(
      await screen.findByRole("button", { name: RE_CORNER_SHOP })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save stop" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Add a product or the cash taken"
    );
    expect(countCalls(spy, `POST ${BASE}/runs/${RUN_ID}/visits`)).toBe(0);
  });
});

describe("Salesbus empty, error and offline states", () => {
  it("says so when there are no routes", async () => {
    signInAlready();
    routeFetch({
      ...SIGNED_IN_ROUTES,
      [ROUTES]: () => json(200, page([])),
      [RUNS]: () => json(200, page([])),
    });
    render(<VanApp />);

    expect(await screen.findByText(RE_NO_ROUTES_YET)).toBeInTheDocument();
  });

  it("shows a failed load with a way to try again", async () => {
    signInAlready();
    let fail = true;
    routeFetch({
      ...SIGNED_IN_ROUTES,
      [ROUTES]: () =>
        fail ? json(500, { detail: "x" }) : json(200, page([ROUTE])),
      [RUNS]: () => json(200, page([])),
    });
    render(<VanApp />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong"
    );
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("North run")).toBeInTheDocument();
  });

  it("shows a banner while the device is offline", async () => {
    window.sessionStorage.clear();
    routeFetch({});
    render(<VanApp />);
    await screen.findByRole("heading", { name: "Sign in to Salesbus" });

    window.dispatchEvent(new Event("offline"));

    expect(
      await screen.findByText(RE_NO_CONNECTION_WHAT_YOU_HAVE_EN)
    ).toBeInTheDocument();
    window.dispatchEvent(new Event("online"));
    await waitFor(() =>
      expect(screen.queryByText(RE_NO_CONNECTION_WHAT_YOU_HAVE_EN)).toBeNull()
    );
  });

  it("adds a route once even when Add route is pressed twice", async () => {
    signInAlready();
    const keys: (string | null)[] = [];
    routeFetch({
      ...SIGNED_IN_ROUTES,
      [RUNS]: () => json(200, page([])),
      [CREATE_ROUTE]: async (request) => {
        keys.push(request.headers.get("Idempotency-Key"));
        await new Promise((resolve) => setTimeout(resolve, 20));
        return json(201, {
          ...ROUTE,
          id: "6a8b1c2d-4f6e-4d9f-8c3d-3e5f7a9b1c2d",
          name: "East run",
        });
      },
    });
    render(<VanApp />);

    fireEvent.click(await screen.findByRole("button", { name: "Routes" }));
    fireEvent.change(screen.getByLabelText("Route name"), {
      target: { value: "East run" },
    });
    fireEvent.change(screen.getByLabelText(RE_STOPS_ONE_PER_LINE), {
      target: { value: "Pier\nMarket" },
    });
    const add = screen.getByRole("button", { name: "Add route" });
    fireEvent.click(add);
    fireEvent.click(add);

    expect(await screen.findByText("East run")).toBeInTheDocument();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toBeTruthy();
  });
});

describe("Salesbus start-up", () => {
  it("refreshes a saved session once when React runs the start-up twice", async () => {
    signInAlready();
    const spy = routeFetch({
      ...SIGNED_IN_ROUTES,
      [RUNS]: () => json(200, page([])),
    });
    // StrictMode runs effects twice in development; two sessions would send the
    // same token twice, which the server treats as a replay (#3047).
    render(
      <StrictMode>
        <VanApp />
      </StrictMode>
    );

    await waitFor(() => expect(countCalls(spy, ROUTES)).toBeGreaterThan(0));
    expect(countCalls(spy, REFRESH)).toBe(1);
  });
});
