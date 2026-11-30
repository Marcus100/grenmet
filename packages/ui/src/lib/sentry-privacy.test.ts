import { describe, expect, it } from "vitest";
import {
  scrubSentryEvent,
  scrubSentryTransaction,
  sentryTraceLifecycle,
} from "./sentry-privacy";

// A transaction as the SDK builds it: personal data in the URL, the query
// string, the transaction name (a token in the path) and span data.
const transactionWithPersonalData = {
  type: "transaction",
  transaction: "GET /bookings/manage/Xq9rT2vLp8sWz4nBcD1eF6gH",
  request: {
    url: "https://bookings.example.test/manage?email=jane.doe@example.test",
  },
  contexts: { trace: { op: "http.server", data: {} } },
  spans: [
    {
      description: "GET /bookings/manage/Xq9rT2vLp8sWz4nBcD1eF6gH",
      data: {
        "url.full":
          "https://bookings.example.test/manage/Xq9rT2vLp8sWz4nBcD1eF6gH?email=jane.doe@example.test",
      },
    },
  ],
};

describe("scrubSentryTransaction", () => {
  it("drops a transaction carrying an email in the query and a token in the path", () => {
    const hookInput = structuredClone(transactionWithPersonalData);
    expect(scrubSentryTransaction(hookInput)).toBeNull();
  });

  it("returns null for any input, so no performance data is sent", () => {
    expect(scrubSentryTransaction(undefined)).toBeNull();
    expect(scrubSentryTransaction({})).toBeNull();
    expect(scrubSentryTransaction(transactionWithPersonalData)).toBeNull();
  });
});

describe("sentryTraceLifecycle", () => {
  it("is static, so beforeSendTransaction runs for every transaction", () => {
    expect(sentryTraceLifecycle).toBe("static");
  });
});

describe("scrubSentryEvent tags", () => {
  it("keeps the phone-app error tags when their values are codes", () => {
    const event = scrubSentryEvent({
      tags: {
        app: "printix",
        error_class: "TypeError",
        release: "1.15.0",
        area: "offline-sync",
      },
    } as never);
    expect(event.tags).toEqual({
      app: "printix",
      error_class: "TypeError",
      release: "1.15.0",
      area: "offline-sync",
    });
  });

  it("drops a phone-app tag whose value is not a code name", () => {
    const event = scrubSentryEvent({
      tags: {
        app: "Printix Scanner for jane@example.test",
        error_class: "Error: token 12345",
        release: "x".repeat(40),
      },
    } as never);
    expect(event.tags).toBeUndefined();
  });

  it("never keeps an inherited property name as a tag", () => {
    const event = scrubSentryEvent({
      tags: { constructor: "anything", area: "offline-sync" },
    } as never);
    expect(event.tags).toEqual({ area: "offline-sync" });
  });
});
