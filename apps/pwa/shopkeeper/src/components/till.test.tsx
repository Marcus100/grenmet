// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Till } from "@/components/till";
import { parseLogin, ShopSession } from "@/lib/session";
import {
  countCalls,
  json,
  loginBody,
  ORIGIN,
  routeFetch,
} from "@/test/shop-fetch";

const ONE_VOIDED = /1 voided/u;
const BREAD_TEXT = /Bread/u;
const OPEN_TODAY_FIRST = /Open Today first/u;
const AT_MOST_100 = /at most 100 different items/u;
const SHOWING_20 = /Showing 20 of 25 matches/u;
const SEARCHABLE = /products are searchable/u;
const MILK_TILE = /^Milk 1L\s*XCD/u;
const SETTLE_FIRST = /Settle the sale in progress first/u;
const BREAD_TILE = /^Bread\s*XCD/u;
const BOX_UNIT = /box/u;
const CHECK_TODAY = /Check Today/u;
const MAY_BE_RECORDED = /may already be recorded/u;
const EACH_UNIT = /each/u;
const SIX_PACK = /six-pack/u;
const CHARGE_MILK = /Charge XCD 12.50/u;
const CHARGE = /Charge/u;
const EXACT = /Exact/u;
const MILK_1L = /Milk 1L/u;
const ANY_MILK = /Milk/u;
const MYSTERY_TIN = /Mystery tin/u;
const NO_FAVOURITES_YET = /No favourites yet/u;
const NO_PRODUCT_MATCHES_THAT = /No product matches that/u;
const NOTHING_IN_THE_BASKET_YET = /Nothing in the basket yet/u;
const RECEIPT_7 = /Receipt 7/u;
const YES_VOID = /Yes, void/u;
const HAS_NO_PRICE_YET = /has no price yet/u;

const PRODUCTS = "GET /api/v1/commerce/org/products";
const FAVOURITES = "GET /api/v1/commerce/org/favourites";
const SETTINGS = "GET /api/v1/commerce/org/settings";
const SALES = "POST /api/v1/commerce/org/sales";
const DAY = "GET /api/v1/commerce/org/sales";

const SHOP = {
  id: "2c4e6a8b-1d3f-4a5b-9c7d-0e2f4a6b8c1d",
  name: "Harbour Shop",
  role: "owner" as const,
};
const USER_ID = "7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e";
const ATTEMPT_KEY = `shopkeeper.sale.${USER_ID}.${SHOP.id}`;
const MILK_ID = "9f1e2d3c-4b5a-4698-8a7b-6c5d4e3f2a1b";
const BREAD_ID = "8e0d1c2b-3a49-4587-9a6b-5c4d3e2f1a0b";
const NOPRICE_ID = "7d6c5b4a-3948-4857-8a6b-1c2d3e4f5a6b";
const MILK_UNIT = "11111111-2222-4333-8444-555555555555";
const BREAD_UNIT = "66666666-7777-4888-8999-aaaaaaaaaaaa";

function product(id: string, name: string, priceMinor: number | null) {
  return {
    id,
    name,
    base_unit: "each",
    zero_rated: false,
    favourite_position: null,
    current_price:
      priceMinor === null
        ? null
        : {
            id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
            product_id: id,
            amount_minor: priceMinor,
            currency: "XCD",
            effective_from: "2026-12-01T00:00:00Z",
            created_at: "2026-12-01T00:00:00Z",
          },
    created_at: "2026-12-01T00:00:00Z",
  };
}

function page(data: unknown[]) {
  return { data, count: data.length, page: 1, size: 200 };
}

const MILK = product(MILK_ID, "Milk 1L", 1250);
const BREAD = product(BREAD_ID, "Bread", 400);
const NOPRICE = product(NOPRICE_ID, "Mystery tin", null);

function unitPage(productId: string, unitId: string) {
  return page([
    {
      id: unitId,
      product_id: productId,
      name: "each",
      units_per_unit: 1,
      barcode: null,
      created_at: "2026-12-01T00:00:00Z",
    },
  ]);
}

function receipt(overrides: Record<string, unknown> = {}) {
  return {
    id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
    receipt_number: 7,
    kind: "sale",
    voids_sale_id: null,
    voided_by_sale_id: null,
    currency: "XCD",
    total_minor: 2900,
    vat_minor: 0,
    tendered_minor: 5000,
    change_minor: 2100,
    recorded_by: null,
    void_reason: null,
    sold_at: "2026-12-05T15:30:00Z",
    lines: [
      {
        line_number: 1,
        product_id: MILK_ID,
        product_unit_id: MILK_UNIT,
        description: "Milk 1L (each)",
        quantity: 2,
        unit_price_minor: 1250,
        catalogue_price_minor: 1250,
        line_total_minor: 2500,
        vat_rate_bp: 0,
        vat_minor: 0,
      },
      {
        line_number: 2,
        product_id: BREAD_ID,
        product_unit_id: BREAD_UNIT,
        description: "Bread (each)",
        quantity: 1,
        unit_price_minor: 400,
        catalogue_price_minor: 400,
        line_total_minor: 400,
        vat_rate_bp: 0,
        vat_minor: 0,
      },
    ],
    ...overrides,
  };
}

function dayBody(sales: unknown[], totalMinor: number, voidCount = 0) {
  return {
    date: "2026-12-05",
    sale_count: sales.length - voidCount,
    void_count: voidCount,
    total_minor: totalMinor,
    vat_minor: 0,
    data: sales,
    count: sales.length,
    page: 1,
    size: 100,
  };
}

/** The routes a till needs to open: favourites, products, settings and units. */
function catalogueRoutes(favourites = [MILK, BREAD]) {
  return {
    [FAVOURITES]: () => json(200, page(favourites)),
    [PRODUCTS]: () => json(200, page([MILK, BREAD, NOPRICE])),
    [SETTINGS]: () =>
      json(200, {
        vat_registered: false,
        standard_rate_bp: 1500,
        vat_registration_number: null,
      }),
    [`GET /api/v1/commerce/org/products/${MILK_ID}/units`]: () =>
      json(200, unitPage(MILK_ID, MILK_UNIT)),
    [`GET /api/v1/commerce/org/products/${BREAD_ID}/units`]: () =>
      json(200, unitPage(BREAD_ID, BREAD_UNIT)),
  };
}

function openTill(onPending?: (pending: boolean) => void) {
  const session = new ShopSession({ origin: ORIGIN, storage: null });
  session.adopt(parseLogin(loginBody({})));
  const onSwitch = vi.fn();
  const view = render(
    <Till
      business={SHOP}
      onPending={onPending}
      onSwitchBusiness={onSwitch}
      session={session}
    />
  );
  return { onSwitch, unmount: view.unmount };
}

async function tap(name: string | RegExp) {
  fireEvent.click(await screen.findByRole("button", { name }));
}

function bodyOf(spy: ReturnType<typeof routeFetch>, key: string) {
  const [method, path] = key.split(" ");
  const call = spy.mock.calls.find(
    ([request]) =>
      request.method === method && new URL(request.url).pathname === path
  );
  return call ? call[0].clone().json() : Promise.resolve(null);
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("selling", () => {
  it("records a three-item cash sale once and shows the server's receipt", async () => {
    const created = receipt();
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => json(201, created),
    });
    openTill();

    await tap(MILK_1L);
    await tap(MILK_1L);
    await tap(BREAD_TEXT);
    // Two taps on one product are one line of two, and its unit is read once.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: CHARGE })).toHaveTextContent(
        "XCD 29.00 (3 items)"
      )
    );
    expect(
      countCalls(spy, `GET /api/v1/commerce/org/products/${MILK_ID}/units`)
    ).toBe(1);

    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: "XCD 50.00" }));
    expect(screen.getByRole("status")).toHaveTextContent("Change XCD 21.00");
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));

    expect(await screen.findByText("Sale recorded.")).toBeInTheDocument();
    expect(screen.getByText("Receipt 7")).toBeInTheDocument();
    expect(screen.getByText("XCD 29.00")).toBeInTheDocument();
    expect(screen.getByText("XCD 21.00")).toBeInTheDocument();

    expect(countCalls(spy, SALES)).toBe(1);
    const request = spy.mock.calls.find(
      ([r]) => r.method === "POST" && new URL(r.url).pathname.endsWith("/sales")
    )?.[0];
    const body = await bodyOf(spy, SALES);
    // The client id makes a retry safe: the header is the same id as the body's.
    expect(request?.headers.get("Idempotency-Key")).toBe(body.id);
    expect(request?.headers.get("X-Barrels-Organisation")).toBe(SHOP.id);
    expect(body.tendered_minor).toBe(5000);
    expect(body.lines).toEqual([
      {
        product_unit_id: MILK_UNIT,
        quantity: 2,
        unit_price_minor: 1250,
        vat_rate_bp: 0,
      },
      {
        product_unit_id: BREAD_UNIT,
        quantity: 1,
        unit_price_minor: 400,
        vat_rate_bp: 0,
      },
    ]);

    // A new sale starts with an empty basket.
    fireEvent.click(screen.getByRole("button", { name: "New sale" }));
    expect(await screen.findByText(NOTHING_IN_THE_BASKET_YET)).toBeVisible();
  });

  it("sends a double tap on Complete sale once", async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SALES]: async () => {
        await gate;
        return json(201, receipt());
      },
    });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    const complete = screen.getByRole("button", { name: "Complete sale" });
    // All three taps land before React re-renders, so only the ref guard stops them.
    act(() => {
      complete.click();
      complete.click();
      complete.click();
    });
    release?.();

    await screen.findByText("Sale recorded.");
    expect(countCalls(spy, SALES)).toBe(1);
  });

  it("re-sends the same client id after a lost answer, never a new sale", async () => {
    let attempts = 0;
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new TypeError("Failed to fetch");
        }
        return json(200, receipt());
      },
    });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The sale may already be recorded."
    );
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");

    const ids = await Promise.all(
      spy.mock.calls
        .filter(([r]) => r.method === "POST" && r.url.endsWith("/sales"))
        .map(([r]) =>
          r
            .clone()
            .json()
            .then((body) => body.id)
        )
    );
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it("keeps Complete sale off while the cash is short and says by how much", async () => {
    routeFetch({ ...catalogueRoutes(), [SALES]: () => json(201, receipt()) });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    const complete = await screen.findByRole("button", {
      name: "Complete sale",
    });
    expect(complete).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Cash given (XCD)"), {
      target: { value: "10" },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Short by XCD 2.50.");
    expect(complete).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Cash given (XCD)"), {
      target: { value: "12.50" },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Change XCD 0.00");
    expect(complete).toBeEnabled();
  });

  it("adds a custom amount and sends it as a described line", async () => {
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => json(201, receipt()),
    });
    openTill();
    await screen.findByText("Favourites");

    fireEvent.change(screen.getByLabelText("What is it? (optional)"), {
      target: { value: "Phone repair" },
    });
    fireEvent.change(screen.getByLabelText("Price (XCD)"), {
      target: { value: "35.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add to basket" }));
    expect(screen.getByRole("button", { name: CHARGE })).toHaveTextContent(
      "XCD 35.50"
    );
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");

    const body = await bodyOf(spy, SALES);
    expect(body.lines).toEqual([
      {
        description: "Phone repair",
        quantity: 1,
        unit_price_minor: 3550,
        vat_rate_bp: 0,
      },
    ]);
  });

  it("refuses a custom amount that is not an amount", async () => {
    routeFetch({ ...catalogueRoutes() });
    openTill();
    await screen.findByText("Favourites");
    fireEvent.change(screen.getByLabelText("Price (XCD)"), {
      target: { value: "twelve" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add to basket" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Type an amount");
    expect(screen.getByText(NOTHING_IN_THE_BASKET_YET)).toBeVisible();
  });

  it("sends the VAT rate for a registered business", async () => {
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SETTINGS]: () =>
        json(200, {
          vat_registered: true,
          standard_rate_bp: 1500,
          vat_registration_number: "T-1",
        }),
      [SALES]: () => json(201, receipt()),
    });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    expect((await bodyOf(spy, SALES)).lines[0].vat_rate_bp).toBe(1500);
  });

  it("changes quantity and clears the basket", async () => {
    routeFetch({ ...catalogueRoutes() });
    openTill();
    await tap(MILK_1L);
    await tap("One more Milk 1L (each)");
    expect(screen.getByRole("button", { name: CHARGE })).toHaveTextContent(
      "XCD 25.00 (2 items)"
    );
    fireEvent.click(
      screen.getByRole("button", { name: "One fewer Milk 1L (each)" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "One fewer Milk 1L (each)" })
    );
    expect(screen.getByText(NOTHING_IN_THE_BASKET_YET)).toBeVisible();
    expect(screen.getByRole("button", { name: "Charge" })).toBeDisabled();
  });

  it("shows a server refusal in words and keeps the basket", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () =>
        json(400, { detail: "The cash given is less than the total" }),
    });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The service refused this."
    );
    fireEvent.click(screen.getByRole("button", { name: "Back to basket" }));
    expect(
      await screen.findByRole("button", { name: CHARGE_MILK })
    ).toBeVisible();
  });

  it("shares the receipt through the system share sheet when there is one", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, share });
    routeFetch({ ...catalogueRoutes(), [SALES]: () => json(201, receipt()) });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Share receipt" })
    );

    expect(share).toHaveBeenCalledTimes(1);
    expect(share.mock.calls[0]?.[0].text).toContain("Total XCD 29.00");
  });

  it("offers no share button where the phone has no share sheet", async () => {
    vi.stubGlobal("navigator", { ...navigator, share: undefined });
    routeFetch({ ...catalogueRoutes(), [SALES]: () => json(201, receipt()) });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    expect(
      screen.queryByRole("button", { name: "Share receipt" })
    ).not.toBeInTheDocument();
  });
});

describe("finding products", () => {
  it("says so when there are no favourites, and still lets you search", async () => {
    routeFetch({ ...catalogueRoutes([]) });
    openTill();
    expect(await screen.findByText(NO_FAVOURITES_YET)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Search products"), {
      target: { value: "brea" },
    });
    expect(screen.getByRole("button", { name: BREAD_TEXT })).toBeVisible();
    expect(screen.queryByRole("button", { name: ANY_MILK })).toBeNull();
  });

  it("says so when a search finds nothing", async () => {
    routeFetch({ ...catalogueRoutes() });
    openTill();
    await screen.findByText("Favourites");
    fireEvent.change(screen.getByLabelText("Search products"), {
      target: { value: "zzz" },
    });
    expect(screen.getByText(NO_PRODUCT_MATCHES_THAT)).toBeVisible();
  });

  it("will not add a product with no price", async () => {
    routeFetch({ ...catalogueRoutes() });
    openTill();
    await screen.findByText("Favourites");
    fireEvent.change(screen.getByLabelText("Search products"), {
      target: { value: "mystery" },
    });
    await tap(MYSTERY_TIN);
    expect(screen.getByText(HAS_NO_PRICE_YET)).toBeVisible();
    expect(screen.getByRole("button", { name: "Charge" })).toBeDisabled();
  });

  it("shows no signal on opening, with a way to try again", async () => {
    let up = false;
    routeFetch({
      ...catalogueRoutes(),
      [FAVOURITES]: () => {
        if (!up) {
          throw new TypeError("Failed to fetch");
        }
        return json(200, page([MILK]));
      },
    });
    openTill();
    expect(await screen.findByRole("alert")).toHaveTextContent("No connection");
    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: MILK_1L })).toBeVisible();
  });

  it("shows a loading state while the products come", () => {
    routeFetch({
      ...catalogueRoutes(),
      [FAVOURITES]: () => new Promise<Response>(() => undefined),
    });
    openTill();
    expect(screen.getByRole("status")).toHaveTextContent("Loading products");
  });

  it("reads the unit's failure as a problem, not a silent miss", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [`GET /api/v1/commerce/org/products/${MILK_ID}/units`]: () =>
        json(404, { detail: "no" }),
    });
    openTill();
    await tap(MILK_1L);
    expect(await screen.findByRole("alert")).toHaveTextContent("not available");
    expect(screen.getByRole("button", { name: "Charge" })).toBeDisabled();
  });
});

describe("today", () => {
  it("lists the day's sales and the total from the API", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([receipt()], 2900)),
    });
    openTill();
    await tap("Today");

    expect(await screen.findByText("Takings today")).toBeVisible();
    expect(screen.getByText("XCD 29.00", { selector: "p" })).toBeVisible();
    expect(screen.getByText("1 sale")).toBeVisible();
    expect(screen.getByText("Receipt 7")).toBeVisible();
  });

  it("shows an empty day in words", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([], 0)),
    });
    openTill();
    await tap("Today");
    expect(await screen.findByText("No sales yet today.")).toBeVisible();
    expect(screen.getByText("XCD 0.00")).toBeVisible();
  });

  it("shows a failed load with a way to try again", async () => {
    let up = false;
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () =>
        up ? json(200, dayBody([], 0)) : json(500, { detail: "boom" }),
    });
    openTill();
    await tap("Today");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong"
    );
    up = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No sales yet today.")).toBeVisible();
  });

  it("opens a receipt and voids it after a confirmation, with one id", async () => {
    let day = dayBody([receipt()], 2900);
    const voidReceipt = receipt({
      id: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      receipt_number: 8,
      kind: "void",
      voids_sale_id: receipt().id,
      total_minor: -2900,
    });
    const spy = routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, day),
      [`POST /api/v1/commerce/org/sales/${receipt().id}/voids`]: () => {
        day = dayBody(
          [voidReceipt, receipt({ voided_by_sale_id: voidReceipt.id })],
          0,
          1
        );
        return json(201, voidReceipt);
      },
    });
    openTill();
    await tap("Today");
    fireEvent.click(await screen.findByRole("button", { name: RECEIPT_7 }));

    expect(screen.getByText("2 x Milk 1L (each)")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Void this sale" }));
    // Nothing is sent until the confirmation is accepted.
    expect(
      countCalls(spy, `POST /api/v1/commerce/org/sales/${receipt().id}/voids`)
    ).toBe(0);
    const group = screen.getByRole("group", { name: "Confirm void" });
    fireEvent.click(within(group).getByRole("button", { name: YES_VOID }));

    expect(await screen.findByText("Takings today")).toBeVisible();
    expect(screen.getByText(ONE_VOIDED)).toBeVisible();
    expect(screen.getByText("Receipt 7 (voided)")).toBeVisible();
    const voidCall = spy.mock.calls.find(([r]) =>
      r.url.endsWith("/voids")
    )?.[0];
    const body = await voidCall?.clone().json();
    expect(voidCall?.headers.get("Idempotency-Key")).toBe(body.id);
  });

  it("can back out of a void", async () => {
    const spy = routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([receipt()], 2900)),
    });
    openTill();
    await tap("Today");
    fireEvent.click(await screen.findByRole("button", { name: RECEIPT_7 }));
    fireEvent.click(screen.getByRole("button", { name: "Void this sale" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep the sale" }));
    expect(
      screen.getByRole("button", { name: "Void this sale" })
    ).toBeVisible();
    expect(spy.mock.calls.some(([r]) => r.url.endsWith("/voids"))).toBe(false);
  });

  it("says when the role may not void", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([receipt()], 2900)),
      [`POST /api/v1/commerce/org/sales/${receipt().id}/voids`]: () =>
        json(403, { detail: "no" }),
    });
    openTill();
    await tap("Today");
    fireEvent.click(await screen.findByRole("button", { name: RECEIPT_7 }));
    fireEvent.click(screen.getByRole("button", { name: "Void this sale" }));
    fireEvent.click(screen.getByRole("button", { name: YES_VOID }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your role does not allow this."
    );
  });

  it("offers no void on a sale that is already voided or on a void", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () =>
        json(
          200,
          dayBody(
            [
              receipt({
                voided_by_sale_id: "cccccccc-dddd-4eee-8fff-000000000000",
              }),
            ],
            0
          )
        ),
    });
    openTill();
    await tap("Today");
    fireEvent.click(await screen.findByRole("button", { name: RECEIPT_7 }));
    expect(screen.getByText("This sale was voided.")).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Void this sale" })
    ).not.toBeInTheDocument();
  });

  it("keeps the basket when you look at Today and come back", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([], 0)),
    });
    openTill();
    await tap(MILK_1L);
    await tap("Today");
    await screen.findByText("No sales yet today.");
    await tap("Sell");
    expect(
      await screen.findByRole("button", { name: CHARGE_MILK })
    ).toBeVisible();
  });
});

describe("after a lost answer", () => {
  async function loseTheAnswer(status: "lost" | "server") {
    let attempts = 0;
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        attempts += 1;
        if (attempts === 1) {
          if (status === "lost") {
            throw new TypeError("Failed to fetch");
          }
          return json(503, { detail: "down" });
        }
        return json(200, receipt());
      },
    });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByRole("alert");
    return spy;
  }

  async function salesIds(spy: ReturnType<typeof routeFetch>) {
    return await Promise.all(
      spy.mock.calls
        .filter(([r]) => r.method === "POST" && r.url.endsWith("/sales"))
        .map(([r]) =>
          r
            .clone()
            .json()
            .then((body) => body.id)
        )
    );
  }

  it("locks the cash, the quick amounts and Back until the sale is settled", async () => {
    const spy = await loseTheAnswer("lost");
    expect(screen.getByLabelText("Cash given (XCD)")).toBeDisabled();
    expect(screen.getByRole("button", { name: EXACT })).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Back to basket" })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    const ids = await salesIds(spy);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
  });

  it("treats a server failure like a lost answer", async () => {
    const spy = await loseTheAnswer("server");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The sale may already be recorded."
    );
    expect(screen.getByLabelText("Cash given (XCD)")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    const ids = await salesIds(spy);
    expect(ids[0]).toBe(ids[1]);
  });

  it("stays locked after a look at Today, and cancelling says to check Today first", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        throw new TypeError("Failed to fetch");
      },
      [DAY]: () => json(200, dayBody([], 0)),
    });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByRole("alert");

    await tap("Today");
    await screen.findByText("No sales yet today.");
    await tap("Sell");
    expect(await screen.findByLabelText("Cash given (XCD)")).toBeDisabled();
    expect(screen.getByLabelText("Cash given (XCD)")).toHaveValue("12.50");

    fireEvent.click(screen.getByRole("button", { name: "Cancel this sale" }));
    expect(screen.getByText(OPEN_TODAY_FIRST)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Yes, cancel this sale" })
    );
    expect(
      await screen.findByRole("button", { name: CHARGE_MILK })
    ).toBeVisible();
  });
});

describe("limits and notices", () => {
  it("blocks the 101st different line with a message", async () => {
    routeFetch({ ...catalogueRoutes() });
    openTill();
    await screen.findByText("Favourites");
    for (let index = 1; index <= 101; index += 1) {
      fireEvent.change(screen.getByLabelText("Price (XCD)"), {
        target: { value: String(index) },
      });
      fireEvent.click(screen.getByRole("button", { name: "Add to basket" }));
    }
    expect(screen.getByText(AT_MOST_100)).toBeVisible();
    expect(screen.getByRole("button", { name: CHARGE })).toHaveTextContent(
      "(100 items)"
    );
  });

  it("lets the cashier pick a unit, smallest first, and sells that unit", async () => {
    const SIX = "99999999-aaaa-4bbb-8ccc-dddddddddddd";
    const spy = routeFetch({
      ...catalogueRoutes(),
      [`GET /api/v1/commerce/org/products/${MILK_ID}/units`]: () =>
        json(
          200,
          page([
            {
              id: MILK_UNIT,
              product_id: MILK_ID,
              name: "each",
              units_per_unit: 1,
              barcode: null,
              created_at: "2026-12-01T00:00:00Z",
            },
            {
              id: SIX,
              product_id: MILK_ID,
              name: "six-pack",
              units_per_unit: 6,
              barcode: null,
              created_at: "2026-12-01T00:00:00Z",
            },
          ])
        ),
      [SALES]: () => json(201, receipt()),
    });
    openTill();
    await tap(MILK_1L);
    // The picker shows each unit with its price; the smallest is preselected.
    const group = await screen.findByRole("group", {
      name: "Sell Milk 1L as",
    });
    expect(within(group).getByRole("radio", { name: EACH_UNIT })).toBeChecked();
    expect(within(group).getByText("XCD 75.00")).toBeVisible();
    fireEvent.click(within(group).getByRole("radio", { name: SIX_PACK }));
    fireEvent.click(
      within(group).getByRole("button", { name: "Add selected unit" })
    );
    // A second tap on the same product reuses the cached units and asks again.
    await tap(MILK_TILE);
    fireEvent.click(
      await screen.findByRole("button", { name: "Add selected unit" })
    );
    expect(
      countCalls(spy, `GET /api/v1/commerce/org/products/${MILK_ID}/units`)
    ).toBe(1);
    // Lines for different units of one product stay separate.
    expect(screen.getByText("Milk 1L (six-pack)")).toBeVisible();
    expect(screen.getByText("Milk 1L (each)")).toBeVisible();
    expect(screen.getByRole("button", { name: CHARGE })).toHaveTextContent(
      "XCD 87.50"
    );

    fireEvent.click(screen.getByRole("button", { name: CHARGE }));
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    expect((await bodyOf(spy, SALES)).lines).toEqual([
      {
        product_unit_id: SIX,
        quantity: 1,
        unit_price_minor: 7500,
        vat_rate_bp: 0,
      },
      {
        product_unit_id: MILK_UNIT,
        quantity: 1,
        unit_price_minor: 1250,
        vat_rate_bp: 0,
      },
    ]);
  });

  it("says plainly when a product has no unit", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [`GET /api/v1/commerce/org/products/${MILK_ID}/units`]: () =>
        json(200, page([])),
    });
    openTill();
    await tap(MILK_1L);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "no unit set up"
    );
  });

  it("says when search results are cut off at 20", async () => {
    const many = Array.from({ length: 25 }, (_, index) =>
      product(
        `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        `Tin ${index}`,
        100
      )
    );
    routeFetch({
      ...catalogueRoutes(),
      [PRODUCTS]: () => json(200, page(many)),
    });
    openTill();
    await screen.findByText("Favourites");
    fireEvent.change(screen.getByLabelText("Search products"), {
      target: { value: "tin" },
    });
    expect(screen.getByText(SHOWING_20)).toBeVisible();
  });

  it("says when the catalogue is larger than what search can see", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [PRODUCTS]: () => json(200, { ...page([MILK]), count: 5000 }),
    });
    openTill();
    await screen.findByText("Favourites");
    fireEvent.change(screen.getByLabelText("Search products"), {
      target: { value: "milk" },
    });
    expect(screen.getByText(SEARCHABLE)).toBeVisible();
  });

  it("hints at the format when the cash is not an amount", async () => {
    routeFetch({ ...catalogueRoutes() });
    openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.change(await screen.findByLabelText("Cash given (XCD)"), {
      target: { value: "twelve" },
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Type an amount like 12.50."
    );
  });

  it("shows each sale once when Show more overlaps", async () => {
    const first = receipt();
    const second = receipt({
      id: "dddddddd-eeee-4fff-8000-111111111111",
      receipt_number: 8,
    });
    const third = receipt({
      id: "eeeeeeee-ffff-4000-8111-222222222222",
      receipt_number: 9,
    });
    let calls = 0;
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => {
        calls += 1;
        return json(200, {
          ...dayBody(calls === 1 ? [first, second] : [second, third], 100),
          count: 3,
        });
      },
    });
    openTill();
    await tap("Today");
    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    await screen.findByText("Receipt 9");
    expect(screen.getAllByText("Receipt 8")).toHaveLength(1);
  });
});

describe("a sale that may exist survives leaving the screen", () => {
  async function startSale() {
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
  }

  async function ids(spy: ReturnType<typeof routeFetch>) {
    return await Promise.all(
      spy.mock.calls
        .filter(([r]) => r.method === "POST" && r.url.endsWith("/sales"))
        .map(([r]) =>
          r
            .clone()
            .json()
            .then((body) => body.id)
        )
    );
  }

  it("opens locked, with the same id, after a tab switch while the request is in flight", async () => {
    let lose: (() => void) | undefined;
    let first = true;
    const spy = routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([], 0)),
      [SALES]: () => {
        if (first) {
          first = false;
          return new Promise<Response>((_resolve, reject) => {
            lose = () => reject(new TypeError("Failed to fetch"));
          });
        }
        return json(200, receipt());
      },
    });
    openTill();
    await startSale();
    await tap("Today");
    await screen.findByText("No sales yet today.");
    await tap("Sell");
    expect(await screen.findByLabelText("Cash given (XCD)")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Back to basket" })).toBeNull();

    // The answer is lost: the same locked sale is re-sent with the same id.
    await act(async () => {
      lose?.();
      await Promise.resolve();
    });
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    const sent = await ids(spy);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(sent[1]);
  });

  it("opens the receipt when the answer lands while on Today", async () => {
    let answer: ((response: Response) => void) | undefined;
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([], 0)),
      [SALES]: () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    });
    openTill();
    await startSale();
    await tap("Today");
    await screen.findByText("No sales yet today.");
    await act(async () => {
      answer?.(json(201, receipt()));
      await Promise.resolve();
    });
    expect(await screen.findByText("Sale recorded.")).toBeVisible();
  });

  it("blocks Switch business while a sale may exist", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const { onSwitch } = openTill();
    expect(
      screen.getByRole("button", { name: "Switch business" })
    ).toBeEnabled();
    await startSale();
    await screen.findByRole("alert");
    const switchButton = screen.getByRole("button", {
      name: "Switch business",
    });
    expect(switchButton).toBeDisabled();
    expect(screen.getByText(SETTLE_FIRST)).toBeVisible();
    fireEvent.click(switchButton);
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("restores the locked sale after a reload and retries with the same id", async () => {
    let attempts = 0;
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new TypeError("Failed to fetch");
        }
        return json(200, receipt());
      },
    });
    const first = openTill();
    await startSale();
    await screen.findByRole("alert");
    // Only this tab's sessionStorage holds it.
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
    expect(window.localStorage.length).toBe(0);

    // A reload: everything in memory is gone, a new till opens.
    first.unmount();
    openTill();
    expect(await screen.findByLabelText("Cash given (XCD)")).toBeDisabled();
    expect(screen.getByLabelText("Cash given (XCD)")).toHaveValue("12.50");
    expect(screen.getByText("XCD 12.50", { selector: "p" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Switch business" })
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    const sent = await ids(spy);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(sent[1]);
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
  });

  it("forgets the sale when the cashier cancels it", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    openTill();
    await startSale();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Cancel this sale" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Yes, cancel this sale" })
    );
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
    expect(
      await screen.findByRole("button", { name: "Switch business" })
    ).toBeEnabled();
  });
});

describe("the unit picker", () => {
  const BREAD_SIX = "12121212-3434-4565-8787-989898989898";

  function twoUnits(productId: string, eachId: string, otherId: string) {
    return json(
      200,
      page(
        [
          [eachId, "each", 1],
          [otherId, "box", 6],
        ].map(([id, name, per]) => ({
          id,
          product_id: productId,
          name,
          units_per_unit: per,
          barcode: null,
          created_at: "2026-12-01T00:00:00Z",
        }))
      )
    );
  }

  it("starts each product on its smallest unit, takes focus, and gives it back", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [`GET /api/v1/commerce/org/products/${MILK_ID}/units`]: () =>
        twoUnits(MILK_ID, MILK_UNIT, "99999999-aaaa-4bbb-8ccc-dddddddddddd"),
      [`GET /api/v1/commerce/org/products/${BREAD_ID}/units`]: () =>
        twoUnits(BREAD_ID, BREAD_UNIT, BREAD_SIX),
    });
    openTill();
    await tap(MILK_TILE);
    const milkPicker = await screen.findByRole("group", {
      name: "Sell Milk 1L as",
    });
    expect(milkPicker).toHaveFocus();
    // Pick the larger unit, then tap another product without adding.
    fireEvent.click(within(milkPicker).getByRole("radio", { name: BOX_UNIT }));
    await tap(BREAD_TILE);
    const breadPicker = await screen.findByRole("group", {
      name: "Sell Bread as",
    });
    expect(
      within(breadPicker).getByRole("radio", { name: EACH_UNIT })
    ).toBeChecked();

    fireEvent.click(
      within(breadPicker).getByRole("button", { name: "Cancel" })
    );
    expect(screen.getByRole("button", { name: BREAD_TILE })).toHaveFocus();
  });
});

describe("what counts as a definite refusal", () => {
  async function pay() {
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
  }

  it("treats a 2xx with an unreadable body as recorded and asks for a check of Today", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [DAY]: () => json(200, dayBody([], 0)),
      [SALES]: () => json(201, { not: "a receipt" }),
    });
    openTill();
    await pay();

    expect(await screen.findByText(CHECK_TODAY)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Complete sale" })).toBeNull();
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Switch business" })
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Open Today" }));
    await screen.findByText("No sales yet today.");
    await tap("Sell");
    // Still waiting for the cashier to confirm; the basket is not emptied yet.
    fireEvent.click(
      await screen.findByRole("button", {
        name: "I have checked: start a new sale",
      })
    );
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
    expect(await screen.findByText(NOTHING_IN_THE_BASKET_YET)).toBeVisible();
  });

  it("keeps a sale locked after a 408 and re-sends the same id", async () => {
    let attempts = 0;
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        attempts += 1;
        return attempts === 1
          ? json(408, { detail: "timeout" })
          : json(200, receipt());
      },
    });
    openTill();
    await pay();
    expect(await screen.findByRole("alert")).toHaveTextContent(MAY_BE_RECORDED);
    expect(screen.getByLabelText("Cash given (XCD)")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    const sent = await Promise.all(
      spy.mock.calls
        .filter(([r]) => r.method === "POST" && r.url.endsWith("/sales"))
        .map(([r]) =>
          r
            .clone()
            .json()
            .then((body) => body.id)
        )
    );
    expect(sent[0]).toBe(sent[1]);
  });

  it("says the sale already exists after a 409 and offers Today", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => json(409, { detail: "id_reused" }),
    });
    openTill();
    await pay();
    expect(
      await screen.findByText("This sale already exists. Check Today.")
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Open Today" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Switch business" })
    ).toBeDisabled();
  });

  it("re-sends the same body when the VAT setting changed in between", async () => {
    let vatOn = true;
    let attempts = 0;
    const spy = routeFetch({
      ...catalogueRoutes(),
      [SETTINGS]: () =>
        json(200, {
          vat_registered: vatOn,
          standard_rate_bp: 1500,
          vat_registration_number: null,
        }),
      [SALES]: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new TypeError("Failed to fetch");
        }
        return json(200, receipt());
      },
    });
    const first = openTill();
    await pay();
    await screen.findByRole("alert");
    first.unmount();
    vatOn = false;
    openTill();
    await screen.findByLabelText("Cash given (XCD)");
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByText("Sale recorded.");
    const bodies = await Promise.all(
      spy.mock.calls
        .filter(([r]) => r.method === "POST" && r.url.endsWith("/sales"))
        .map(([r]) => r.clone().text())
    );
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toBe(bodies[1]);
    expect(JSON.parse(bodies[1] ?? "{}").lines[0].vat_rate_bp).toBe(1500);
  });

  it("tells the app a sale is pending, so sign-out waits", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const onPending = vi.fn();
    openTill(onPending);
    await pay();
    await screen.findByRole("alert");
    expect(onPending).toHaveBeenLastCalledWith(true);
  });

  it("keeps the lock in memory when sessionStorage refuses a write", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    openTill();
    await pay();
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Cash given (XCD)")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Switch business" })
    ).toBeDisabled();
  });
});

describe("a stored sale", () => {
  it("is not restored for another person and is dropped when it is not valid", async () => {
    routeFetch({
      ...catalogueRoutes(),
      [SALES]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const first = openTill();
    await tap(MILK_1L);
    await tap(CHARGE);
    fireEvent.click(await screen.findByRole("button", { name: EXACT }));
    fireEvent.click(screen.getByRole("button", { name: "Complete sale" }));
    await screen.findByRole("alert");
    const stored = window.sessionStorage.getItem(ATTEMPT_KEY) ?? "";
    first.unmount();

    // Another person's key: this cashier sees nothing of it.
    window.sessionStorage.clear();
    window.sessionStorage.setItem(
      `shopkeeper.sale.00000000-0000-4000-8000-000000000000.${SHOP.id}`,
      stored
    );
    const second = openTill();
    expect(await screen.findByText("Favourites")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Switch business" })
    ).toBeEnabled();
    second.unmount();

    // A stored sale that breaks the server's limits is removed, not restored.
    const broken = JSON.parse(stored);
    broken.body.lines[0].quantity = 0;
    window.sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(broken));
    openTill();
    expect(await screen.findByText("Favourites")).toBeVisible();
    expect(window.sessionStorage.getItem(ATTEMPT_KEY)).toBeNull();
  });
});
