import { AuthApiError } from "@barrelsgd/auth";
import { describe, expect, it } from "vitest";
import {
  isStepUpNotice,
  outcomeForStatus,
  parseStepUpCode,
  STEP_UP_MESSAGES,
  STEP_UP_NOTICE,
  stepUpRequired,
} from "./step-up";

function formWith(code: string | undefined): FormData {
  const data = new FormData();
  if (code !== undefined) data.set("code", code);
  return data;
}

describe("stepUpRequired", () => {
  it("maps a 403 step_up_required to the typed result", () => {
    const error = new AuthApiError(
      403,
      "Enter a current authenticator code",
      [],
      "step_up_required"
    );
    expect(stepUpRequired(error)).toEqual({ status: "step_up_required" });
  });

  it("ignores other 403s, other codes and non-auth errors", () => {
    expect(
      stepUpRequired(new AuthApiError(403, "Forbidden", [], "other"))
    ).toBeNull();
    expect(
      stepUpRequired(new AuthApiError(403, "Forbidden", [], undefined))
    ).toBeNull();
    expect(
      stepUpRequired(new AuthApiError(409, "x", [], "step_up_required"))
    ).toBeNull();
    expect(stepUpRequired(new Error("boom"))).toBeNull();
  });
});

describe("parseStepUpCode", () => {
  it("accepts exactly six digits, ignoring spaces", () => {
    expect(parseStepUpCode(formWith("123456"))).toBe("123456");
    expect(parseStepUpCode(formWith("123 456"))).toBe("123456");
  });

  it("refuses anything else", () => {
    expect(parseStepUpCode(formWith("12345"))).toBeUndefined();
    expect(parseStepUpCode(formWith("1234567"))).toBeUndefined();
    expect(parseStepUpCode(formWith("abcdef"))).toBeUndefined();
    expect(parseStepUpCode(formWith(undefined))).toBeUndefined();
  });
});

describe("outcomeForStatus", () => {
  it("maps the step-up endpoint statuses to outcomes", () => {
    expect(outcomeForStatus(400)).toBe("wrong-code");
    expect(outcomeForStatus(429)).toBe("locked");
    expect(outcomeForStatus(403)).toBe("sign-in-again");
    expect(outcomeForStatus(422)).toBe("malformed");
    expect(outcomeForStatus(500)).toBe("failed");
  });

  it("gives the success outcome the required wording", () => {
    expect(STEP_UP_MESSAGES.verified).toBe(
      "Verified for 10 minutes. Try again."
    );
  });
});

describe("isStepUpNotice", () => {
  it("is true only for the step-up notice code", () => {
    expect(isStepUpNotice(STEP_UP_NOTICE)).toBe(true);
    expect(isStepUpNotice("payout-recorded")).toBe(false);
    expect(isStepUpNotice(undefined)).toBe(false);
  });
});
