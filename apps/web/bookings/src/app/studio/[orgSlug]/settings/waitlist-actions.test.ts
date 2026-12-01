import { beforeEach, describe, expect, it, vi } from "vitest";
import { ORG_ID, session } from "@/test/studio";

const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  }),
}));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/session", () => ({
  getSession: vi.fn(() => Promise.resolve(session)),
}));
vi.mock("@/lib/studio-api", () => ({
  findOrganisation: vi.fn(),
  setWaitlistEnabled: vi.fn(() => Promise.resolve({ enabled: true })),
}));

import { findOrganisation, setWaitlistEnabled } from "@/lib/studio-api";
import { setWaitlistAction } from "./waitlist-actions";

const IDLE = { status: "idle" } as const;

function form(enabled: boolean): FormData {
  const data = new FormData();
  if (enabled) {
    data.set("enabled", "on");
  }
  return data;
}

function givenRole(role: "owner" | "admin" | "member") {
  vi.mocked(findOrganisation).mockResolvedValue({
    id: ORG_ID,
    name: "Sea Salt",
    slug: "sea-salt",
    role,
  } as Awaited<ReturnType<typeof findOrganisation>>);
}

describe("setWaitlistAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("turns the waitlist on when the box is ticked", async () => {
    givenRole("owner");
    const result = await setWaitlistAction("sea-salt", IDLE, form(true));

    expect(setWaitlistEnabled).toHaveBeenCalledWith("tok", ORG_ID, true);
    expect(result).toMatchObject({ status: "success" });
    expect(revalidatePath).toHaveBeenCalledWith("/studio/sea-salt/settings");
  });

  it("turns it off when the box is clear (the default)", async () => {
    givenRole("admin");
    const result = await setWaitlistAction("sea-salt", IDLE, form(false));

    expect(setWaitlistEnabled).toHaveBeenCalledWith("tok", ORG_ID, false);
    expect(result).toMatchObject({
      status: "success",
      message: expect.stringContaining("The waitlist is off"),
    });
  });

  it("refuses a member before any change", async () => {
    givenRole("member");
    const result = await setWaitlistAction("sea-salt", IDLE, form(true));

    expect(result).toMatchObject({ status: "error", kind: "forbidden" });
    expect(setWaitlistEnabled).not.toHaveBeenCalled();
  });
});
