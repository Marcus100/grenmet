import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clear: vi.fn(),
  client: vi.fn(),
  del: vi.fn(),
  redirect: vi.fn(),
  report: vi.fn(),
  session: vi.fn(),
}));

const { FakeResponseError } = vi.hoisted(() => {
  class HoistedResponseError extends Error {
    data: unknown;
    status: number;
    constructor(status: number, data: unknown) {
      super(`failed with status ${status}`);
      this.status = status;
      this.data = data;
    }
  }
  return { FakeResponseError: HoistedResponseError };
});

vi.mock("@barrelsgd/api-client", () => ({
  authDeleteUserMe: mocks.del,
  createClient: mocks.client,
  ResponseError: FakeResponseError,
}));
vi.mock("@barrelsgd/auth/server", () => ({ clearSessionCookie: mocks.clear }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    mocks.redirect(path);
    throw new Error(`REDIRECT ${path}`);
  },
}));
vi.mock("@/lib/auth-config", () => ({
  getAuthConfig: () => ({
    authApiBaseUrl: "http://api",
    authApiPrefix: "/api/v1",
  }),
}));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

import { DELETE_IDLE } from "@/lib/delete-account";
import { deleteMyAccountAction } from "./actions";

const EMPLOYED =
  "You are still employed. Contact HR before deleting your account.";
const REDIRECTED = "REDIRECT /account-deleted";

function form(confirmation: string, erase = false): FormData {
  const data = new FormData();
  data.set("confirmation", confirmation);
  if (erase) data.set("erase_business_contacts", "on");
  return data;
}

function apiAnswers(result: Promise<unknown>) {
  mocks.del.mockReturnValue({ unwrap: () => result });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ accessToken: "account-token" });
  mocks.client.mockImplementation((config: unknown) => ({
    config,
    interceptors: { request: { use: vi.fn() } },
  }));
  mocks.clear.mockResolvedValue(undefined);
  apiAnswers(Promise.resolve({ message: "User deleted successfully" }));
});

describe("deleteMyAccountAction", () => {
  it("refuses without the typed word and calls nothing", async () => {
    const state = await deleteMyAccountAction(DELETE_IDLE, form("delete"));
    expect(state).toEqual({
      status: "error",
      message: "Type DELETE to confirm.",
    });
    expect(mocks.del).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it("deletes with the person's own token, then clears the cookie and lands on the public page", async () => {
    await expect(
      deleteMyAccountAction(DELETE_IDLE, form("DELETE", true))
    ).rejects.toThrow(REDIRECTED);
    expect(mocks.del).toHaveBeenCalledWith({
      body: { erase_business_contacts: true },
      client: expect.anything(),
    });
    expect(mocks.client).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: { Authorization: "Bearer account-token" },
      })
    );
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    expect(mocks.redirect).toHaveBeenCalledWith("/account-deleted");
  });

  it("does not erase business contacts unless the box is ticked", async () => {
    await expect(
      deleteMyAccountAction(DELETE_IDLE, form("DELETE"))
    ).rejects.toThrow(REDIRECTED);
    expect(mocks.del).toHaveBeenCalledWith(
      expect.objectContaining({ body: { erase_business_contacts: false } })
    );
  });

  it("still reports success when the cookie cannot be cleared", async () => {
    mocks.clear.mockRejectedValue(new Error("cookies are read-only"));
    await expect(
      deleteMyAccountAction(DELETE_IDLE, form("DELETE"))
    ).rejects.toThrow(REDIRECTED);
    expect(mocks.report).toHaveBeenCalledWith(
      expect.any(Error),
      "account-delete-cookie"
    );
  });

  it("asks for a fresh sign-in when there is no session", async () => {
    mocks.session.mockResolvedValue(null);
    const state = await deleteMyAccountAction(DELETE_IDLE, form("DELETE"));
    expect(state).toEqual({
      status: "error",
      message:
        "Your sign-in has ended. Sign in again, then delete your account.",
    });
    expect(mocks.del).not.toHaveBeenCalled();
  });

  it("asks to sign in again when the sign-in is too old", async () => {
    apiAnswers(
      Promise.reject(
        new FakeResponseError(403, {
          code: "recent_sign_in_required",
          detail:
            "For your safety, sign in again before deleting your account.",
        })
      )
    );
    const state = await deleteMyAccountAction(DELETE_IDLE, form("DELETE"));
    expect(state).toEqual({
      status: "reauth",
      message: "For your safety, sign in again before deleting your account.",
    });
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("shows the API's reason for another 403 (still employed) and keeps the session", async () => {
    apiAnswers(
      Promise.reject(new FakeResponseError(403, { detail: EMPLOYED }))
    );
    const state = await deleteMyAccountAction(DELETE_IDLE, form("DELETE"));
    expect(state).toEqual({ status: "error", message: EMPLOYED });
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("asks for a fresh sign-in on a 401", async () => {
    apiAnswers(
      Promise.reject(new FakeResponseError(401, { detail: "Not signed in" }))
    );
    const state = await deleteMyAccountAction(DELETE_IDLE, form("DELETE"));
    expect(state.status).toBe("error");
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it("reports an unexpected failure with one plain sentence", async () => {
    apiAnswers(Promise.reject(new Error("network down")));
    const state = await deleteMyAccountAction(DELETE_IDLE, form("DELETE"));
    expect(state).toEqual({
      status: "error",
      message: "Your account could not be deleted. Try again in a moment.",
    });
    expect(mocks.report).toHaveBeenCalledWith(
      expect.any(Error),
      "account-delete"
    );
    expect(mocks.clear).not.toHaveBeenCalled();
  });
});
