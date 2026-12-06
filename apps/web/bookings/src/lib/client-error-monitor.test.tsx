// @vitest-environment jsdom
import { PUBLIC_ENV_READY_EVENT } from "@barrelsgd/ui/lib/public-env";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({
  captureException: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
  init: vi.fn(),
  loads: 0,
}));

vi.mock("@sentry/nextjs", () => {
  sentry.loads += 1;
  return {
    captureException: sentry.captureException,
    captureRouterTransitionStart: sentry.captureRouterTransitionStart,
    init: sentry.init,
  };
});

const DSN = "https://public@sentry.example.test/1";
const UNHANDLED_ERROR = {
  mechanism: { handled: false, type: "auto.browser.global_handlers.onerror" },
};

/** A fresh copy of the module: it holds one monitor per page load. */
async function freshMonitor() {
  vi.resetModules();
  return await import("./client-error-monitor");
}

/** What /runtime-env.js does once the public settings are in place. */
function publicSettingsArrive() {
  window.dispatchEvent(new Event(PUBLIC_ENV_READY_EVENT));
}

function throwUncaught(error: Error) {
  window.dispatchEvent(new ErrorEvent("error", { error }));
}

async function sdkLoaded() {
  await vi.waitFor(() => expect(sentry.init).toHaveBeenCalledTimes(1));
}

const requestIdleCallback = vi.fn<(callback: () => void) => number>();

/** Listeners the monitor under test attached, so each test starts clean. */
let attached: Parameters<typeof window.removeEventListener>[] = [];
const ignoreError = () => undefined;

beforeEach(() => {
  sentry.loads = 0;
  vi.clearAllMocks();
  // jsdom has no requestIdleCallback; the tests decide when the page is idle.
  vi.stubGlobal("requestIdleCallback", requestIdleCallback);
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
  vi.stubEnv("NEXT_PUBLIC_SENTRY_ENVIRONMENT", "staging");
  vi.stubEnv("NEXT_PUBLIC_RELEASE", "v-test");
  // Vitest fails a run on a window error nobody listens for; these are sent on purpose.
  window.addEventListener("error", ignoreError);
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, "addEventListener").mockImplementation(
    (type: string, listener: unknown, options?: unknown) => {
      attached.push([type, listener, options] as never);
      add(type, listener as EventListener, options as AddEventListenerOptions);
    }
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  for (const listener of attached) window.removeEventListener(...listener);
  attached = [];
  window.removeEventListener("error", ignoreError);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("bookings browser error monitoring", () => {
  it("does not load Sentry when the page starts", async () => {
    const { clientErrorMonitor } = await freshMonitor();
    clientErrorMonitor.start();
    publicSettingsArrive();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sentry.loads).toBe(0);
    expect(sentry.init).not.toHaveBeenCalled();
    expect(clientErrorMonitor.loaded()).toBeNull();
  });

  it("loads Sentry once the page is idle", async () => {
    const { clientErrorMonitor } = await freshMonitor();
    clientErrorMonitor.start();
    publicSettingsArrive();
    await vi.waitFor(() => expect(requestIdleCallback).toHaveBeenCalled());
    expect(sentry.loads).toBe(0);
    requestIdleCallback.mock.calls[0]?.[0]();
    await sdkLoaded();
    expect(sentry.loads).toBe(1);
  });

  it("loads Sentry on the first interaction with the unchanged options", async () => {
    const { clientErrorMonitor } = await freshMonitor();
    clientErrorMonitor.start();
    publicSettingsArrive();
    // Imported after the reset so the functions are the monitor's own copies.
    const {
      scrubSentryEvent,
      scrubSentryTransaction,
      sentryDataCollection,
      sentryIgnoredSpans,
      sentryTraceLifecycle,
    } = await import("@barrelsgd/ui/lib/sentry-privacy");
    window.dispatchEvent(new Event("pointerdown"));
    await sdkLoaded();
    expect(sentry.init).toHaveBeenCalledExactlyOnceWith({
      beforeSend: scrubSentryEvent,
      beforeSendTransaction: scrubSentryTransaction,
      dataCollection: sentryDataCollection,
      debug: false,
      dsn: DSN,
      environment: "staging",
      ignoreSpans: sentryIgnoredSpans,
      release: "v-test",
      traceLifecycle: sentryTraceLifecycle,
      tracesSampleRate: 0,
    });
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("sends an error thrown before Sentry loaded once it has loaded", async () => {
    const { clientErrorMonitor } = await freshMonitor();
    clientErrorMonitor.start();
    const early = new Error("thrown before the settings and the SDK");
    throwUncaught(early);
    expect(sentry.loads).toBe(0);

    publicSettingsArrive();
    await sdkLoaded();
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(
        early,
        UNHANDLED_ERROR
      )
    );
    expect(sentry.init.mock.invocationCallOrder[0]).toBeLessThan(
      sentry.captureException.mock.invocationCallOrder[0] ?? 0
    );
  });

  it("sends an unhandled rejection raised before Sentry loaded", async () => {
    const { clientErrorMonitor } = await freshMonitor();
    clientErrorMonitor.start();
    publicSettingsArrive();
    const reason = new Error("rejected early");
    window.dispatchEvent(
      Object.assign(new Event("unhandledrejection"), { reason })
    );
    await sdkLoaded();
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(reason, {
        mechanism: {
          handled: false,
          type: "auto.browser.global_handlers.onunhandledrejection",
        },
      })
    );
  });

  it("delivers a caught error reported before and after the load", async () => {
    const { clientErrorMonitor, captureClientException } = await freshMonitor();
    clientErrorMonitor.start();
    publicSettingsArrive();
    const before = new Error("reported before the load");
    const after = new Error("reported after the load");
    captureClientException(before, { tags: { area: "studio" } });
    await sdkLoaded();
    captureClientException(after, { tags: { area: "studio" } });
    expect(sentry.captureException.mock.calls).toEqual([
      [before, { tags: { area: "studio" } }],
      [after, { tags: { area: "studio" } }],
    ]);
  });

  it("reports a caught error from a client component by area, skipping an expected 4xx", async () => {
    const { clientErrorMonitor, reportClientError } = await freshMonitor();
    clientErrorMonitor.start();
    publicSettingsArrive();
    const failure = new Error("logo upload failed");
    reportClientError(failure, "studio-logo");
    reportClientError({ status: 422 }, "studio-logo");
    await sdkLoaded();
    reportClientError({ status: 500 }, "studio-gallery");
    expect(sentry.captureException.mock.calls).toEqual([
      [failure, { tags: { area: "studio-logo" } }],
      [{ status: 500 }, { tags: { area: "studio-gallery" } }],
    ]);
  });

  it("loads at once when the visitor interacted before the settings arrived", async () => {
    const { clientErrorMonitor } = await freshMonitor();
    clientErrorMonitor.start();
    window.dispatchEvent(new Event("pointerdown"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Not before the settings say monitoring is on.
    expect(sentry.init).not.toHaveBeenCalled();
    publicSettingsArrive();
    // No idle moment and no further interaction is needed.
    await sdkLoaded();
    expect(requestIdleCallback).not.toHaveBeenCalled();
  });

  it("reports from the error pages before Sentry has loaded", async () => {
    const { clientErrorMonitor } = await freshMonitor();
    const { default: RouteError } = await import("@/app/error");
    clientErrorMonitor.start();
    publicSettingsArrive();
    const error = Object.assign(new Error("render failed"), { digest: "d-1" });
    const { default: GlobalError } = await import("@/app/global-error");
    render(<RouteError error={error} retry={() => undefined} />);
    await sdkLoaded();
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(error, {
        tags: { digest: "d-1" },
      })
    );
    const fatal = Object.assign(new Error("layout failed"), { digest: "d-2" });
    // The last-resort page renders its own document; mount it on the document.
    render(<GlobalError error={fatal} retry={() => undefined} />, {
      container: document,
    });
    await vi.waitFor(() =>
      expect(sentry.captureException).toHaveBeenLastCalledWith(fatal, {
        tags: { digest: "d-2" },
      })
    );
  });

  it("sends nothing and never loads Sentry when no DSN is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const { clientErrorMonitor, captureClientException } = await freshMonitor();
    clientErrorMonitor.start();
    throwUncaught(new Error("before the settings"));
    publicSettingsArrive();
    throwUncaught(new Error("after the settings"));
    captureClientException(new Error("caught"));
    window.dispatchEvent(new Event("pointerdown"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sentry.loads).toBe(0);
    expect(sentry.init).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("forwards router transitions only once Sentry has loaded", async () => {
    const { clientErrorMonitor, captureClientRouterTransitionStart } =
      await freshMonitor();
    clientErrorMonitor.start();
    publicSettingsArrive();
    captureClientRouterTransitionStart("/code", "push");
    expect(sentry.captureRouterTransitionStart).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("keydown"));
    await sdkLoaded();
    await vi.waitFor(() => expect(clientErrorMonitor.loaded()).not.toBeNull());
    captureClientRouterTransitionStart("/code", "push");
    expect(sentry.captureRouterTransitionStart).toHaveBeenCalledExactlyOnceWith(
      "/code",
      "push"
    );
  });
});
