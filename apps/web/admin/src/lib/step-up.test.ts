import { AuthApiError } from "@barrelsgd/auth";
import { describe, expect, it } from "vitest";
import {
  isStepUpNotice,
  outcomeForStatus,
  parseStepUpCode,
  STEP_UP_CODE_PATTERN,
  STEP_UP_NOTICE,
  stepUpMessage,
  stepUpRequired,
  stepUpWindowMinutes,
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
});

describe("stepUpMessage", () => {
  it("names the window the API granted", () => {
    expect(stepUpMessage({ outcome: "verified", minutes: 10 })).toBe(
      "Verified for 10 minutes. Try again."
    );
    expect(stepUpMessage({ outcome: "verified", minutes: 45 })).toBe(
      "Verified for 45 minutes. Try again."
    );
    expect(stepUpMessage({ outcome: "verified", minutes: 1 })).toBe(
      "Verified for 1 minute. Try again."
    );
  });

  it("names no window when the API's answer gave none", () => {
    expect(stepUpMessage({ outcome: "verified" })).toBe("Verified. Try again.");
  });

  it("is empty before any result", () => {
    expect(stepUpMessage({ outcome: "idle" })).toBe("");
  });

  it("keeps the fixed wording of a refusal", () => {
    expect(stepUpMessage({ outcome: "locked" })).toBe(
      "Too many wrong codes. Wait a few minutes before you try again."
    );
  });
});

describe("stepUpWindowMinutes", () => {
  it("is the whole minutes between the verification and its expiry", () => {
    expect(
      stepUpWindowMinutes("2026-12-02T10:00:00Z", "2026-12-02T10:30:00Z")
    ).toBe(30);
    expect(
      stepUpWindowMinutes("2026-12-02T10:00:00.400Z", "2026-12-02T10:10:00Z")
    ).toBe(10);
    expect(
      stepUpWindowMinutes("2026-12-02T10:00:00Z", "2026-12-02T12:00:00Z")
    ).toBe(120);
  });

  it("is undefined for an unreadable or empty window", () => {
    expect(stepUpWindowMinutes("not a date", "2026-12-02T10:30:00Z")).toBe(
      undefined
    );
    expect(
      stepUpWindowMinutes("2026-12-02T10:00:00Z", "2026-12-02T10:00:00Z")
    ).toBe(undefined);
    expect(
      stepUpWindowMinutes("2026-12-02T10:30:00Z", "2026-12-02T10:00:00Z")
    ).toBe(undefined);
  });
});

describe("STEP_UP_CODE_PATTERN", () => {
  // The browser checks `pattern` as a whole-value match with the `v` flag.
  const pattern = new RegExp(`^(?:${STEP_UP_CODE_PATTERN})$`, "v");
  const samples = [
    "123456",
    "123 456",
    " 12 34 56 ",
    "1 2 3 4 5 6",
    "12345",
    "1234567",
    "abcdef",
    "123-456",
    "",
  ];

  it("lets a pasted code with spaces through", () => {
    expect(pattern.test("123 456")).toBe(true);
    expect(pattern.test("1234567")).toBe(false);
  });

  it.each(samples)("agrees with the server parse for %j", (value) => {
    expect(pattern.test(value)).toBe(
      parseStepUpCode(formWith(value)) !== undefined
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
