import { beforeEach, describe, expect, it, vi } from "vitest";

const jar = vi.hoisted(() => {
  const values = new Map<string, string>();
  return {
    values,
    get: vi.fn((name: string) =>
      values.has(name) ? { name, value: values.get(name) } : undefined
    ),
    set: vi.fn((name: string, value: string) => {
      values.set(name, value);
    }),
    delete: vi.fn((options: { name: string }) => {
      values.delete(options.name);
    }),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: () => Promise.resolve(jar) }));

const {
  PAYOUT_DRAFT_COOKIE,
  clearPayoutDraft,
  readPayoutDraft,
  savePayoutDraft,
} = await import("./payout-draft");

const ORG = "22222222-2222-4222-8222-222222222222";
const PAYOUT = {
  organisationId: ORG,
  amountMinor: 125_050,
  reference: "BANK-REF-1",
  note: "November",
};

describe("payout draft", () => {
  beforeEach(() => {
    jar.values.clear();
    vi.clearAllMocks();
  });

  it("keeps the draft in a short-lived, server-only cookie for the payments page", async () => {
    await savePayoutDraft(PAYOUT);
    expect(jar.set).toHaveBeenCalledWith(
      PAYOUT_DRAFT_COOKIE,
      expect.any(String),
      expect.objectContaining({
        httpOnly: true,
        maxAge: 900,
        path: "/payments",
        sameSite: "strict",
        secure: true,
      })
    );
    expect(await readPayoutDraft()).toEqual(PAYOUT);
  });

  it("reads nothing when there is no draft or it does not parse", async () => {
    expect(await readPayoutDraft()).toBeUndefined();
    jar.values.set(PAYOUT_DRAFT_COOKIE, "not json");
    expect(await readPayoutDraft()).toBeUndefined();
    jar.values.set(
      PAYOUT_DRAFT_COOKIE,
      JSON.stringify({ organisation_id: ORG, amount: "0", reference: "R" })
    );
    expect(await readPayoutDraft()).toBeUndefined();
  });

  it("is removed by clear", async () => {
    await savePayoutDraft(PAYOUT);
    await clearPayoutDraft();
    expect(jar.delete).toHaveBeenCalledWith({
      name: PAYOUT_DRAFT_COOKIE,
      path: "/payments",
    });
    expect(await readPayoutDraft()).toBeUndefined();
  });
});
