import { describe, expect, it } from "vitest";
import {
  classifyWaitlistFailure,
  WAITLIST_WINDOW_LABELS,
  WAITLIST_WINDOWS,
} from "./waitlist";

const CONTACT_BUSINESS = /contact the business/u;
const THREE_REQUESTS = /three open waitlist requests/u;
const CONFIRM_EMAIL = /confirm your email address/u;
const NOT_OPEN_ON_DAY = /not open on this day/u;

describe("waitlist failures", () => {
  it("names the switched-off business by the API's stable code", () => {
    const failure = classifyWaitlistFailure(
      409,
      { code: "WAITLIST_CLOSED" },
      "code-request"
    );
    expect(failure.code).toBe("closed");
    expect(failure.message).toMatch(CONTACT_BUSINESS);
  });

  it("says a closed day plainly, by the API's WAITLIST_DAY_CLOSED code", () => {
    const failure = classifyWaitlistFailure(
      409,
      { code: "WAITLIST_DAY_CLOSED" },
      "code-request"
    );
    expect(failure.code).toBe("day_closed");
    expect(failure.message).toMatch(NOT_OPEN_ON_DAY);
    expect(failure.message).not.toMatch(CONTACT_BUSINESS);
  });

  it("finds WAITLIST_DAY_CLOSED inside the detail text on the join", () => {
    const failure = classifyWaitlistFailure(
      409,
      { detail: "WAITLIST_DAY_CLOSED: no working hours" },
      "join"
    );
    expect(failure.code).toBe("day_closed");
  });

  it("finds WAITLIST_FULL inside the detail text when no code is sent", () => {
    const failure = classifyWaitlistFailure(
      409,
      { detail: "WAITLIST_FULL: three active entries" },
      "join"
    );
    expect(failure.code).toBe("full");
    expect(failure.message).toMatch(THREE_REQUESTS);
  });

  it("asks for the email confirmation on a 403 without a plain message", () => {
    const failure = classifyWaitlistFailure(
      403,
      { code: "email_verification_required" },
      "join"
    );
    expect(failure.code).toBe("verification");
    expect(failure.message).toMatch(CONFIRM_EMAIL);
  });

  it("reads a 429 by the step: a send limit on the code, a lock on the check", () => {
    expect(classifyWaitlistFailure(429, {}, "code-request").code).toBe(
      "code_limited"
    );
    expect(classifyWaitlistFailure(429, {}, "code-confirm").code).toBe(
      "code_locked"
    );
    expect(classifyWaitlistFailure(429, {}, "join").code).toBe("rate_limited");
  });

  it("treats a wrong code (400) as rejected and a 404 as not offered", () => {
    expect(classifyWaitlistFailure(400, {}, "code-confirm").code).toBe(
      "code_rejected"
    );
    expect(classifyWaitlistFailure(404, {}, "join").code).toBe("not_found");
  });

  it("falls back to unavailable for anything it does not know", () => {
    expect(classifyWaitlistFailure(500, {}, "join").code).toBe("unavailable");
  });
});

describe("waitlist windows", () => {
  it("labels every window the API accepts", () => {
    for (const option of WAITLIST_WINDOWS) {
      expect(WAITLIST_WINDOW_LABELS[option]).toBeTruthy();
    }
    expect(WAITLIST_WINDOWS).toEqual([
      "any",
      "morning",
      "afternoon",
      "evening",
    ]);
  });
});
