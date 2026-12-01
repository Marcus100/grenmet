import type { MerchantAccountPublic } from "@barrelsgd/api-client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  findOrganisation: vi.fn(),
  listMerchantAccounts: vi.fn(),
  saveWipayAccount: vi.fn(),
  startWipayTestCheckout: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock("@/lib/session", () => ({ getSession: mocks.getSession }));
vi.mock("@/lib/studio-api", () => ({
  findOrganisation: mocks.findOrganisation,
  listMerchantAccounts: mocks.listMerchantAccounts,
  saveWipayAccount: mocks.saveWipayAccount,
  startWipayTestCheckout: mocks.startWipayTestCheckout,
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.reportError }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (target: string) => {
    throw new Error(`NEXT_REDIRECT:${target}`);
  },
}));

import {
  saveWipayAccountAction,
  setWipayEnabledAction,
  startWipayTestCheckoutAction,
} from "./wipay-actions";

const ORG = "sea-salt";
const IDLE = { status: "idle" as const };
const SECRET_KEY = "wipay-test-api-key-01";
const SECRET_HOOK = "wipay-test-webhook-secret-01";
const NOW = "2026-11-30T09:00:00Z";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }
  return data;
}

function stored(overrides: Partial<MerchantAccountPublic> = {}) {
  return {
    data: [
      {
        provider: "wipay",
        environment: "sandbox",
        enabled: false,
        has_credentials: true,
        has_webhook_secret: true,
        sandbox_verified_at: null,
        live_approved_at: null,
        updated_at: NOW,
        ...overrides,
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue({ accessToken: "tok" });
  mocks.findOrganisation.mockResolvedValue({ id: "org-1", role: "owner" });
  mocks.listMerchantAccounts.mockResolvedValue({ data: [] });
  mocks.saveWipayAccount.mockResolvedValue(stored().data[0]);
});

describe("saveWipayAccountAction", () => {
  it("refuses an account number that is not digits, before any API call", async () => {
    const result = await saveWipayAccountAction(
      ORG,
      IDLE,
      form({ accountNumber: "12-34" })
    );
    expect(result).toMatchObject({ status: "error", kind: "invalid" });
    expect(mocks.saveWipayAccount).not.toHaveBeenCalled();
  });

  it("sends sandbox and omits blank secrets so the stored ones are kept", async () => {
    await saveWipayAccountAction(
      ORG,
      IDLE,
      form({ accountNumber: "1234567", apiKey: "", webhookSecret: "" })
    );
    const body = mocks.saveWipayAccount.mock.calls[0]?.[2];
    expect(body).toEqual({
      environment: "sandbox",
      enabled: false,
      account_number: "1234567",
    });
  });

  it("sends typed secrets to the API and never returns them", async () => {
    mocks.listMerchantAccounts.mockResolvedValue(stored());
    const result = await saveWipayAccountAction(
      ORG,
      IDLE,
      form({
        accountNumber: "1234567",
        apiKey: SECRET_KEY,
        webhookSecret: SECRET_HOOK,
      })
    );
    expect(mocks.saveWipayAccount.mock.calls[0]?.[2]).toMatchObject({
      api_key: SECRET_KEY,
      webhook_secret: SECRET_HOOK,
    });
    expect(JSON.stringify(result)).not.toContain(SECRET_KEY);
    expect(JSON.stringify(result)).not.toContain(SECRET_HOOK);
    expect(result).toMatchObject({ status: "success" });
  });

  it("keeps an approved live account live and never sends live otherwise", async () => {
    mocks.listMerchantAccounts.mockResolvedValue(
      stored({
        environment: "live",
        sandbox_verified_at: NOW,
        live_approved_at: NOW,
      })
    );
    await saveWipayAccountAction(ORG, IDLE, form({ apiKey: SECRET_KEY }));
    expect(mocks.saveWipayAccount.mock.calls[0]?.[2]).toMatchObject({
      environment: "live",
    });
  });

  it("refuses a member before any API call", async () => {
    mocks.findOrganisation.mockResolvedValue({ id: "org-1", role: "member" });
    const result = await saveWipayAccountAction(ORG, IDLE, form({}));
    expect(result).toMatchObject({ status: "error", kind: "forbidden" });
    expect(mocks.saveWipayAccount).not.toHaveBeenCalled();
  });

  it("reports a 401 from the payments API without sending the person to sign-in", async () => {
    const { ResponseError } = await import("@barrelsgd/api-client");
    mocks.listMerchantAccounts.mockRejectedValue(
      new ResponseError({
        data: { detail: "" },
        status: 401,
        statusText: "",
        request: new Request("http://api.test/x"),
        response: new Response(null, { status: 401 }),
      })
    );
    const result = await saveWipayAccountAction(ORG, IDLE, form({}));
    expect(result).toMatchObject({ status: "error", kind: "unavailable" });
  });
});

describe("setWipayEnabledAction", () => {
  it("refuses to switch WiPay on before the credentials are saved", async () => {
    const result = await setWipayEnabledAction(
      ORG,
      IDLE,
      form({ enabled: "true" })
    );
    expect(result).toMatchObject({ status: "error", kind: "invalid" });
    expect(mocks.saveWipayAccount).not.toHaveBeenCalled();
  });

  it("switches on without sending any secret", async () => {
    mocks.listMerchantAccounts.mockResolvedValue(stored());
    await setWipayEnabledAction(ORG, IDLE, form({ enabled: "true" }));
    expect(mocks.saveWipayAccount.mock.calls[0]?.[2]).toEqual({
      environment: "sandbox",
      enabled: true,
    });
  });
});

describe("startWipayTestCheckoutAction", () => {
  it("redirects to an https WiPay page", async () => {
    mocks.startWipayTestCheckout.mockResolvedValue({
      checkout_url: "https://wipay.example/pay/abc",
      intent: {},
    });
    await expect(
      startWipayTestCheckoutAction(ORG, IDLE, form({}))
    ).rejects.toThrow("NEXT_REDIRECT:https://wipay.example/pay/abc");
  });

  it("refuses a non-https address and does not redirect", async () => {
    mocks.startWipayTestCheckout.mockResolvedValue({
      checkout_url: "http://wipay.example/pay/abc",
      intent: {},
    });
    const result = await startWipayTestCheckoutAction(ORG, IDLE, form({}));
    expect(result).toMatchObject({ status: "error", kind: "unavailable" });
  });
});
