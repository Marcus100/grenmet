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
  removeWaitlistEntry: vi.fn(() => Promise.resolve(undefined)),
}));

import { findOrganisation, removeWaitlistEntry } from "@/lib/studio-api";
import { removeWaitlistEntryAction } from "./actions";

const ENTRY = "55555555-5555-4555-8555-555555555555";

function givenRole(role: "owner" | "admin" | "member") {
  vi.mocked(findOrganisation).mockResolvedValue({
    id: ORG_ID,
    name: "Sea Salt",
    slug: "sea-salt",
    role,
  } as Awaited<ReturnType<typeof findOrganisation>>);
}

describe("removeWaitlistEntryAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("removes the entry for an owner or admin and refreshes the list", async () => {
    givenRole("owner");
    const result = await removeWaitlistEntryAction("sea-salt", ENTRY);

    expect(removeWaitlistEntry).toHaveBeenCalledWith("tok", ORG_ID, ENTRY);
    expect(result).toEqual({
      status: "success",
      message: "Removed from the waitlist. They were not emailed.",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/studio/sea-salt/waitlist");
  });

  it("refuses a member before any remove call", async () => {
    givenRole("member");
    const result = await removeWaitlistEntryAction("sea-salt", ENTRY);

    expect(result).toMatchObject({ status: "error", kind: "forbidden" });
    expect(removeWaitlistEntry).not.toHaveBeenCalled();
  });

  it("refuses a malformed entry id without reading the session", async () => {
    const result = await removeWaitlistEntryAction("sea-salt", "not-a-uuid");
    expect(result).toMatchObject({ status: "error", kind: "not_found" });
    expect(removeWaitlistEntry).not.toHaveBeenCalled();
  });
});
