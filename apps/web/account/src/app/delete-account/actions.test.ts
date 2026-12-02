import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  clear: vi.fn(),
  session: vi.fn(),
  report: vi.fn(),
}));

class FakeAuthApiError extends Error {
  status: number;
  detail: string;
  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) => error instanceof FakeAuthApiError,
}));
vi.mock("@barrelsgd/auth/server", () => ({
  authApiFetch: mocks.fetch,
  clearSessionCookie: mocks.clear,
}));
vi.mock("@barrelsgd/api-client", () => ({
  messageSchema: { parse: (value: unknown) => value },
}));
vi.mock("@/lib/auth-config", () => ({
  getAuthConfig: () => ({ authApiBaseUrl: "http://api" }),
}));
vi.mock("@/lib/session", () => ({ getSession: mocks.session }));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

import { deleteMyAccountAction } from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ accessToken: "account-token" });
  mocks.fetch.mockResolvedValue({ message: "User deleted successfully" });
});

describe("deleteMyAccountAction", () => {
  it("refuses without the typed word and calls nothing", async () => {
    const state = await deleteMyAccountAction({
      confirmation: "delete",
      eraseBusinessContacts: false,
    });
    expect(state).toEqual({
      status: "error",
      message: "Type DELETE to confirm.",
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it("deletes with the person's own token, passes the erase choice and signs out", async () => {
    const state = await deleteMyAccountAction({
      confirmation: "DELETE",
      eraseBusinessContacts: true,
    });
    expect(state).toEqual({ status: "deleted" });
    expect(mocks.fetch).toHaveBeenCalledWith(
      expect.anything(),
      "/auth/users/me",
      expect.anything(),
      {
        accessToken: "account-token",
        body: { erase_business_contacts: true },
        method: "DELETE",
      }
    );
    expect(mocks.clear).toHaveBeenCalledTimes(1);
  });

  it("asks for a fresh sign-in when there is no session", async () => {
    mocks.session.mockResolvedValue(null);
    const state = await deleteMyAccountAction({
      confirmation: "DELETE",
      eraseBusinessContacts: false,
    });
    expect(state).toEqual({
      status: "error",
      message:
        "Your sign-in has ended. Sign in again, then delete your account.",
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("shows the API's reason for a 403 (still employed) and keeps the session", async () => {
    mocks.fetch.mockRejectedValue(
      new FakeAuthApiError(
        403,
        "You are still employed. Contact HR before deleting your account."
      )
    );
    const state = await deleteMyAccountAction({
      confirmation: "DELETE",
      eraseBusinessContacts: false,
    });
    expect(state).toEqual({
      status: "error",
      message:
        "You are still employed. Contact HR before deleting your account.",
    });
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("asks for a fresh sign-in on a 401", async () => {
    mocks.fetch.mockRejectedValue(new FakeAuthApiError(401, "Not signed in"));
    const state = await deleteMyAccountAction({
      confirmation: "DELETE",
      eraseBusinessContacts: false,
    });
    expect(state.status).toBe("error");
    expect(mocks.clear).not.toHaveBeenCalled();
  });

  it("reports an unexpected failure with one plain sentence", async () => {
    mocks.fetch.mockRejectedValue(new Error("network down"));
    const state = await deleteMyAccountAction({
      confirmation: "DELETE",
      eraseBusinessContacts: false,
    });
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
