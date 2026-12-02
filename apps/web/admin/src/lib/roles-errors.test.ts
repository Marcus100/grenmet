import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ report: vi.fn() }));

vi.mock("@barrelsgd/auth", () => ({
  isAuthApiError: (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
}));
vi.mock("@/lib/report-error", () => ({ reportError: mocks.report }));

import { refusedWrite, unreadable } from "@/lib/roles-errors";
import {
  SET_UP_AUTHENTICATOR_MESSAGE,
  SIGN_IN_AGAIN_MESSAGE,
  STEP_UP_MESSAGE,
} from "@/lib/roles-form";

function apiError(status: number, detail = ""): Error {
  return Object.assign(new Error("api"), { status, detail });
}

describe("refusedWrite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps a step-up refusal to its message and notice code", () => {
    expect(
      refusedWrite(
        apiError(403, "Needs a code (step_up_required)"),
        "admin-roles"
      )
    ).toEqual({ message: STEP_UP_MESSAGE, notice: "step-up" });
  });

  it("asks for an authenticator when none is enrolled", () => {
    expect(
      refusedWrite(apiError(403, "(superuser_mfa_required)"), "admin-roles")
    ).toEqual({
      message: SET_UP_AUTHENTICATOR_MESSAGE,
      notice: "set-up-authenticator",
    });
  });

  it("passes the API's own text for a 400", () => {
    expect(
      refusedWrite(apiError(400, "Role is still held by people"), "admin-roles")
    ).toEqual({
      message: "Role is still held by people",
      notice: "failed",
    });
  });

  it("says a missing role or person was not found", () => {
    expect(refusedWrite(apiError(404), "admin-roles")).toEqual({
      message: "That role or person no longer exists.",
      notice: "not-found",
    });
  });

  it("reports a server fault and shows the fixed fallback", () => {
    expect(refusedWrite(apiError(500, "db down"), "admin-roles")).toEqual({
      message: "The change was not made. Try again.",
      notice: "failed",
    });
    expect(mocks.report).toHaveBeenCalledWith(expect.any(Error), "admin-roles");
  });

  it("does not report a client refusal", () => {
    refusedWrite(apiError(422), "admin-roles");
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("sends a 401 to sign-in again", () => {
    expect(() => refusedWrite(apiError(401), "admin-roles")).toThrow(
      "NEXT_REDIRECT /signin?sign_in=expired"
    );
  });

  it("rethrows an error that is not an API answer", () => {
    expect(() => refusedWrite(new TypeError("network"), "admin-roles")).toThrow(
      TypeError
    );
  });
});

describe("unreadable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the refusal wording for a 403", () => {
    expect(unreadable(apiError(403, "Forbidden"), "admin-people")).toBe(
      SIGN_IN_AGAIN_MESSAGE
    );
  });

  it("says a 404 could not be found", () => {
    expect(unreadable(apiError(404), "admin-people")).toBe(
      "This could not be found."
    );
  });

  it("uses the generic message and reports a server fault", () => {
    expect(unreadable(apiError(503), "admin-people")).toBe(
      "This could not be loaded. Reload the page to try again."
    );
    expect(mocks.report).toHaveBeenCalledWith(
      expect.any(Error),
      "admin-people"
    );
  });

  it("uses the generic message for a client error without reporting it", () => {
    expect(unreadable(apiError(422), "admin-people")).toBe(
      "This could not be loaded. Reload the page to try again."
    );
    expect(mocks.report).not.toHaveBeenCalled();
  });

  it("sends a 401 to sign-in again", () => {
    expect(() => unreadable(apiError(401), "admin-people")).toThrow(
      "NEXT_REDIRECT /signin?sign_in=expired"
    );
  });

  it("rethrows an error that is not an API answer", () => {
    expect(() => unreadable(new TypeError("boom"), "admin-people")).toThrow(
      TypeError
    );
  });
});
