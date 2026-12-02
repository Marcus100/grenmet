import { ResponseError } from "@barrelsgd/api-client";
import { describe, expect, it } from "vitest";
import { waitlistFailureFrom } from "./waitlist-errors";

const NOT_OPEN_ON_DAY = /not open on this day/u;

function apiError(status: number, data: Record<string, unknown>) {
  return new ResponseError({
    data,
    status,
    statusText: "",
    request: new Request("http://api.test/x"),
    response: new Response(null, { status }),
  });
}

describe("waitlistFailureFrom", () => {
  it("maps a closed day (409 WAITLIST_DAY_CLOSED) to the plain closed-day message", () => {
    const failure = waitlistFailureFrom(
      apiError(409, { code: "WAITLIST_DAY_CLOSED" }),
      "code-request"
    );
    expect(failure.code).toBe("day_closed");
    expect(failure.message).toMatch(NOT_OPEN_ON_DAY);
  });

  it("maps the same closed day on the join step", () => {
    const failure = waitlistFailureFrom(
      apiError(409, { detail: "WAITLIST_DAY_CLOSED" }),
      "join"
    );
    expect(failure.code).toBe("day_closed");
  });

  it("rethrows anything that is not an API answer", () => {
    expect(() => waitlistFailureFrom(new Error("boom"), "join")).toThrow(
      "boom"
    );
  });
});
