import { ResponseError } from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import {
  classifyGoogleFailure,
  failureForOutcome,
  NO_ACCOUNT_DETAIL,
  parseGoogleFailure,
} from "./google-failure";

function apiError(status: number, data: unknown) {
  return new ResponseError({
    data,
    status,
    statusText: "error",
    request: new Request("https://api.test/x"),
    response: new Response(null, { status }),
  });
}

// The literal sentence the API sends. The API test
// test_google_without_matching_account_returns_the_pinned_detail pins it on its side.
const API_NO_ACCOUNT_SENTENCE =
  "No active Barrels account is available for that Google email.";

describe("classifyGoogleFailure", () => {
  it("matches the sentence the API sends, word for word", () => {
    expect(NO_ACCOUNT_DETAIL).toBe(API_NO_ACCOUNT_SENTENCE);
  });

  it("recognises the API's no-account 403 by its stable detail", () => {
    expect(
      classifyGoogleFailure(apiError(403, { detail: API_NO_ACCOUNT_SENTENCE }))
    ).toBe("no-account");
  });

  it("does not treat the same detail on another status as no account", () => {
    expect(
      classifyGoogleFailure(apiError(400, { detail: API_NO_ACCOUNT_SENTENCE }))
    ).toBe("refused");
  });

  it("keeps the other 403s out of the no-account case", () => {
    expect(
      classifyGoogleFailure(
        apiError(403, {
          detail:
            "Google email does not match this account. Verify the current email first.",
        })
      )
    ).toBe("refused");
  });

  it("treats a 4xx with no readable body as refused", () => {
    expect(classifyGoogleFailure(apiError(400, undefined))).toBe("refused");
    expect(classifyGoogleFailure(apiError(403, "text"))).toBe("refused");
  });

  it("treats 5xx API errors as unexpected", () => {
    expect(
      classifyGoogleFailure(apiError(503, { detail: "Google not configured" }))
    ).toBe("unexpected");
  });

  it("treats anything that is not an API response as unexpected", () => {
    expect(classifyGoogleFailure(new TypeError("fetch failed"))).toBe(
      "unexpected"
    );
    expect(classifyGoogleFailure("boom")).toBe("unexpected");
    expect(classifyGoogleFailure(undefined)).toBe("unexpected");
  });
});

describe("failureForOutcome and parseGoogleFailure", () => {
  it("maps only the no-account outcome to the no-account page", () => {
    expect(failureForOutcome("no-account")).toBe("no-account");
    expect(failureForOutcome("refused")).toBe("failed");
    expect(failureForOutcome("unexpected")).toBe("failed");
  });

  it("accepts only the known reason values, otherwise the generic page", () => {
    expect(parseGoogleFailure("no-account")).toBe("no-account");
    expect(parseGoogleFailure("failed")).toBe("failed");
    expect(parseGoogleFailure("<script>")).toBe("failed");
    expect(parseGoogleFailure(null)).toBe("failed");
  });
});
