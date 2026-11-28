import { ResponseError } from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import { SIGNUP_UNAVAILABLE, signupFailure } from "@/lib/signup-errors";

function refusal(status: number, data: unknown): ResponseError {
  return new ResponseError({
    data,
    status,
    statusText: "",
    request: new Request("http://api.test/x"),
    response: new Response(null, { status }),
  });
}

describe("signupFailure", () => {
  it("asks an unverified account to confirm its email, without the code", () => {
    const failure = signupFailure(
      refusal(403, {
        detail:
          "email_verification_required: verify your email to create a business",
      })
    );
    expect(failure.message).toBe("Confirm your email address first.");
    expect(`${failure.message} ${failure.nextStep}`).not.toContain(
      "email_verification_required"
    );
  });

  it("passes on the API's own sentence for one business per account", () => {
    const failure = signupFailure(
      refusal(409, {
        detail:
          "This account already has a business. Barrels staff can add another.",
      })
    );
    expect(failure.kind).toBe("conflict");
    expect(failure.message).toBe(
      "This account already has a business. Barrels staff can add another."
    );
  });

  it("words any other conflict neutrally, never as a second business", () => {
    const failure = signupFailure(
      refusal(409, { detail: "A request with this key is still running" })
    );
    expect(failure.message).toBe("Your business is still being created.");
  });

  it("says sign-up is closed when the switch went off (404)", () => {
    expect(signupFailure(refusal(404, { detail: "Not Found" })).message).toBe(
      "Sign-up is closed right now."
    );
  });

  it("words a failed person check (400) and the hourly limit (429)", () => {
    expect(signupFailure(refusal(400, {})).message).toBe(
      "We could not check that you are a person."
    );
    expect(signupFailure(refusal(429, {})).nextStep).toContain("an hour");
  });

  it("treats a fault or a non-API error as unavailable, so the key is kept", () => {
    expect(signupFailure(refusal(503, {}))).toEqual(SIGNUP_UNAVAILABLE);
    expect(signupFailure(new Error("socket hang up"))).toEqual(
      SIGNUP_UNAVAILABLE
    );
  });
});
