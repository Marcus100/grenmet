import { afterEach, describe, expect, it, vi } from "vitest";

const redirect = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  })
);
const readSessionCookie = vi.hoisted(() => vi.fn());
const joinAccountApp = vi.hoisted(() => vi.fn());
const leaveAccountApp = vi.hoisted(() => vi.fn());
class FakeAuthApiError extends Error {
  status: number;
  constructor(status: number) {
    super("api");
    this.status = status;
  }
}
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) => error instanceof FakeAuthApiError,
}));
vi.mock("@barrelsgd/auth/server", () => ({ readSessionCookie }));
vi.mock("@/lib/auth-config", () => ({ getAuthConfig: () => ({}) }));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));
vi.mock("@/lib/account-apps", () => ({ joinAccountApp, leaveAccountApp }));

import { joinAppFromAccount, leaveAppFromAccount } from "./actions";

function form(app: string) {
  const data = new FormData();
  data.set("app", app);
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

describe("apps actions", () => {
  it("joins and reports it", async () => {
    readSessionCookie.mockResolvedValue("account-session");
    joinAccountApp.mockResolvedValue({ joined: true, pending: false });
    expect(await destination(joinAppFromAccount(form("events")))).toBe(
      "/apps?notice=joined"
    );
    expect(joinAccountApp).toHaveBeenCalledWith("events", "account-session");
  });

  it("reports a staff-app join as a request", async () => {
    readSessionCookie.mockResolvedValue("account-session");
    joinAccountApp.mockResolvedValue({ joined: false, pending: true });
    expect(await destination(joinAppFromAccount(form("gaa-admin")))).toBe(
      "/apps?notice=requested"
    );
  });

  it("leaves and reports it", async () => {
    readSessionCookie.mockResolvedValue("account-session");
    leaveAccountApp.mockResolvedValue({ left: true, still_has_access: false });
    expect(await destination(leaveAppFromAccount(form("events")))).toBe(
      "/apps?notice=left"
    );
  });

  it("says so when a role from elsewhere still gives access", async () => {
    readSessionCookie.mockResolvedValue("account-session");
    leaveAccountApp.mockResolvedValue({ left: true, still_has_access: true });
    expect(await destination(leaveAppFromAccount(form("events")))).toBe(
      "/apps?notice=left-still"
    );
  });

  it("sends a signed-out visitor to the apps page, which asks for sign-in, without calling the API", async () => {
    readSessionCookie.mockResolvedValue(null);
    expect(await destination(leaveAppFromAccount(form("events")))).toBe(
      "/apps"
    );
    expect(leaveAccountApp).not.toHaveBeenCalled();
  });

  it("rejects an app key that is not a plain key", async () => {
    readSessionCookie.mockResolvedValue("account-session");
    expect(await destination(leaveAppFromAccount(form("../x")))).toBe("/apps");
    expect(leaveAccountApp).not.toHaveBeenCalled();
  });

  it("asks to sign in again when the account session has expired", async () => {
    readSessionCookie.mockResolvedValue("account-session");
    leaveAccountApp.mockRejectedValue(new FakeAuthApiError(401));
    expect(await destination(leaveAppFromAccount(form("events")))).toBe(
      "/signin?sign_in=expired&returnTo=%2Fapps"
    );
  });

  it("shows a fixed failure notice for other API errors", async () => {
    readSessionCookie.mockResolvedValue("account-session");
    joinAccountApp.mockRejectedValue(new FakeAuthApiError(403));
    expect(await destination(joinAppFromAccount(form("events")))).toBe(
      "/apps?notice=failed"
    );
  });
});
