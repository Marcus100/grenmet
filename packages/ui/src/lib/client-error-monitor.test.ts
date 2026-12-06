import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClientErrorMonitor } from "./client-error-monitor";
import { PUBLIC_ENV_READY_EVENT } from "./public-env";

const DSN = "https://public@sentry.example.test/1";

/** A browser window, as far as the monitor and the public settings use one. */
function browserWindow() {
  const settings: { __BARRELS_PUBLIC_ENV__?: Record<string, string> } = {};
  return Object.assign(new EventTarget(), settings, {
    requestIdleCallback: vi.fn<(callback: () => void) => number>(),
  });
}

/** What /runtime-env.js does: set the settings, then announce them. */
function publicSettingsArrive(
  page: ReturnType<typeof browserWindow>,
  values: Record<string, string>
) {
  page.__BARRELS_PUBLIC_ENV__ = values;
  page.dispatchEvent(new Event(PUBLIC_ENV_READY_EVENT));
}

function setup() {
  const sdk = {
    captureException: vi.fn<(error: unknown, hint?: unknown) => void>(),
    captureRouterTransitionStart:
      vi.fn<(href: string, navigationType: string) => void>(),
  };
  const init = vi.fn<(loaded: typeof sdk) => void>();
  const load = vi.fn(() => Promise.resolve(sdk));
  const wiring = createClientErrorMonitor({ init, load });
  const loaded = () =>
    vi.waitFor(() => expect(wiring.clientErrorMonitor.loaded()).toBe(sdk));
  return { init, load, loaded, sdk, wiring };
}

let page: ReturnType<typeof browserWindow>;

beforeEach(() => {
  page = browserWindow();
  vi.stubGlobal("window", page);
  vi.stubGlobal("document", { readyState: "complete" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createClientErrorMonitor", () => {
  it("waits for the public settings, then for idle, before loading the SDK", async () => {
    const { wiring, load, loaded, init, sdk } = setup();
    wiring.clientErrorMonitor.start();
    expect(page.requestIdleCallback).not.toHaveBeenCalled();

    publicSettingsArrive(page, { NEXT_PUBLIC_SENTRY_DSN: DSN });
    expect(page.requestIdleCallback).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();

    page.requestIdleCallback.mock.calls[0]?.[0]();
    await loaded();
    expect(load).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledExactlyOnceWith(sdk);
  });

  it("loads as soon as the settings arrive when someone has already interacted", async () => {
    const { wiring, load, loaded } = setup();
    wiring.clientErrorMonitor.start();
    page.dispatchEvent(new Event("keydown"));
    expect(load).not.toHaveBeenCalled();
    publicSettingsArrive(page, { NEXT_PUBLIC_SENTRY_DSN: DSN });
    expect(load).toHaveBeenCalledTimes(1);
    await loaded();
  });

  it("stays off without a DSN: nothing is loaded or sent", async () => {
    const { wiring, load, init, sdk } = setup();
    wiring.clientErrorMonitor.start();
    page.dispatchEvent(new Event("pointerdown"));
    publicSettingsArrive(page, { NEXT_PUBLIC_SENTRY_DSN: "" });
    wiring.captureClientException(new Error("caught"));
    wiring.reportClientError(new Error("caught"), "studio");
    page.dispatchEvent(new Event("pointerdown"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(load).not.toHaveBeenCalled();
    expect(init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  it("delivers captureClientException before and after the load", async () => {
    const { wiring, loaded, sdk } = setup();
    publicSettingsArrive(page, { NEXT_PUBLIC_SENTRY_DSN: DSN });
    wiring.clientErrorMonitor.start();
    const before = new Error("before");
    const after = new Error("after");
    wiring.captureClientException(before, { tags: { digest: "d-1" } });
    await loaded();
    wiring.captureClientException(after);
    expect(sdk.captureException.mock.calls).toEqual([
      [before, { tags: { digest: "d-1" } }],
      [after, undefined],
    ]);
  });

  it("reports a caught error with only its area, and skips an expected 4xx", async () => {
    const { wiring, loaded, sdk } = setup();
    publicSettingsArrive(page, { NEXT_PUBLIC_SENTRY_DSN: DSN });
    wiring.clientErrorMonitor.start();
    const failure = new Error("upload failed");
    wiring.reportClientError(failure, "studio-logo");
    wiring.reportClientError({ status: 422 }, "studio-logo");
    await loaded();
    wiring.reportClientError({ status: 503 }, "studio-cover");
    expect(sdk.captureException.mock.calls).toEqual([
      [failure, { tags: { area: "studio-logo" } }],
      [{ status: 503 }, { tags: { area: "studio-cover" } }],
    ]);
  });

  it("forwards router transitions only once the SDK has loaded", async () => {
    const { wiring, loaded, sdk } = setup();
    publicSettingsArrive(page, { NEXT_PUBLIC_SENTRY_DSN: DSN });
    wiring.clientErrorMonitor.start();
    wiring.captureClientRouterTransitionStart("/studio", "push");
    expect(sdk.captureRouterTransitionStart).not.toHaveBeenCalled();
    page.dispatchEvent(new Event("pointerdown"));
    await loaded();
    wiring.captureClientRouterTransitionStart("/studio", "push");
    expect(sdk.captureRouterTransitionStart).toHaveBeenCalledExactlyOnceWith(
      "/studio",
      "push"
    );
  });
});
