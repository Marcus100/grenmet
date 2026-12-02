import { afterEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  })
);
const getSession = vi.hoisted(() => vi.fn());
const reportError = vi.hoisted(() => vi.fn());
const acceptOrganisationInvitation = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("@/lib/report-error", () => ({ reportError }));
vi.mock("@/lib/account-organisations", () => ({
  acceptOrganisationInvitation,
  describeAcceptFailure: (error: unknown) => {
    const status = (error as { status?: number }).status;
    if (status === 400) return "invalid";
    if (status === 403) return "wrong-email";
    return "failed";
  },
}));

import { acceptInvitation } from "./actions";

const TOKEN = "abc_DEF-1234567890";

function form(token: string) {
  const data = new FormData();
  data.set("token", token);
  return data;
}

async function destination(run: Promise<unknown>) {
  try {
    await run;
  } catch (error) {
    return (error as Error).message.replace("redirect:", "");
  }
  return null;
}

afterEach(() => vi.clearAllMocks());

describe("acceptInvitation", () => {
  it("posts the token to the API and lands on the organisations page", async () => {
    getSession.mockResolvedValue({ accessToken: "access" });
    acceptOrganisationInvitation.mockResolvedValue({});
    expect(await destination(acceptInvitation(form(TOKEN)))).toBe(
      "/organisations?notice=joined"
    );
    expect(acceptOrganisationInvitation).toHaveBeenCalledWith("access", TOKEN);
  });

  it("sends a signed-out visitor to sign in and back to the invitation", async () => {
    getSession.mockResolvedValue(null);
    expect(await destination(acceptInvitation(form(TOKEN)))).toBe(
      `/signin?returnTo=${encodeURIComponent(`/organisations/accept?token=${TOKEN}`)}`
    );
    expect(acceptOrganisationInvitation).not.toHaveBeenCalled();
  });

  it("falls back to the organisations page when the token is malformed", async () => {
    getSession.mockResolvedValue(null);
    expect(await destination(acceptInvitation(form("../etc/passwd")))).toBe(
      "/signin?returnTo=%2Forganisations"
    );
  });

  it("refuses a malformed token without calling the API", async () => {
    getSession.mockResolvedValue({ accessToken: "access" });
    expect(await destination(acceptInvitation(form("../etc/passwd")))).toBe(
      "/organisations/accept?notice=invalid"
    );
    expect(acceptOrganisationInvitation).not.toHaveBeenCalled();
  });

  it.each([
    [400, "invalid"],
    [403, "wrong-email"],
    [500, "failed"],
  ])("maps a %s response to the %s notice", async (status, notice) => {
    getSession.mockResolvedValue({ accessToken: "access" });
    acceptOrganisationInvitation.mockRejectedValue({ status });
    expect(await destination(acceptInvitation(form(TOKEN)))).toBe(
      `/organisations/accept?notice=${notice}`
    );
  });

  it("reports only the failures it cannot explain", async () => {
    getSession.mockResolvedValue({ accessToken: "access" });
    acceptOrganisationInvitation.mockRejectedValue({ status: 400 });
    await destination(acceptInvitation(form(TOKEN)));
    expect(reportError).not.toHaveBeenCalled();
    acceptOrganisationInvitation.mockRejectedValue({ status: 500 });
    await destination(acceptInvitation(form(TOKEN)));
    expect(reportError).toHaveBeenCalledTimes(1);
  });

  it("returns to sign-in with the invitation when the session has expired", async () => {
    getSession.mockResolvedValue({ accessToken: "access" });
    acceptOrganisationInvitation.mockRejectedValue({ status: 401 });
    expect(await destination(acceptInvitation(form(TOKEN)))).toBe(
      `/signin?sign_in=expired&returnTo=${encodeURIComponent(`/organisations/accept?token=${TOKEN}`)}`
    );
  });
});
