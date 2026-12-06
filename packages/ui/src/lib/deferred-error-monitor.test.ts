import { describe, expect, it, type Mock, vi } from "vitest";
import {
  createDeferredErrorMonitor,
  MAX_BUFFERED_ERRORS,
  MAX_LOAD_ATTEMPTS,
} from "./deferred-error-monitor";

interface Sdk {
  captureException: Mock<(error: unknown, hint?: unknown) => void>;
}

const UNHANDLED_ERROR = {
  mechanism: { handled: false, type: "auto.browser.global_handlers.onerror" },
};
const UNHANDLED_REJECTION = {
  mechanism: {
    handled: false,
    type: "auto.browser.global_handlers.onunhandledrejection",
  },
};

function errorEvent(error: unknown, message = "") {
  return Object.assign(new Event("error"), { error, message });
}

function rejectionEvent(reason: unknown) {
  return Object.assign(new Event("unhandledrejection"), { reason });
}

/** A monitor whose SDK download, idle moment and settings the test controls. */
function setup({ enabled = true, envReady = true } = {}) {
  const target = new EventTarget();
  const sdk: Sdk = { captureException: vi.fn() };
  const init = vi.fn();
  let finishLoad: (value: Sdk) => void = () => undefined;
  let failLoad: (reason: unknown) => void = () => undefined;
  const load = vi.fn(
    () =>
      new Promise<Sdk>((resolve, reject) => {
        finishLoad = resolve;
        failLoad = reject;
      })
  );
  let idle: () => void = () => undefined;
  let ready: () => void = () => undefined;
  const monitor = createDeferredErrorMonitor<Sdk>({
    enabled: () => enabled,
    init,
    load,
    ready: (callback) => {
      if (envReady) callback();
      else ready = callback;
    },
    target,
    whenIdle: (callback) => {
      idle = callback;
    },
  });
  return {
    failLoad: async (reason: unknown) => {
      failLoad(reason);
      // Let the rejection reach the monitor's own handlers.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    finishLoad: async () => {
      finishLoad(sdk);
      await vi.waitFor(() => expect(monitor.loaded()).toBe(sdk));
    },
    /** The download succeeds; for tests where init then throws. */
    deliverSdk: async () => {
      finishLoad(sdk);
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    idle: () => idle(),
    init,
    load,
    monitor,
    ready: () => ready(),
    sdk,
    target,
  };
}

describe("createDeferredErrorMonitor", () => {
  it("does not load the SDK until the page is idle", async () => {
    const { monitor, load, idle, finishLoad, init, sdk } = setup();
    monitor.start();
    expect(load).not.toHaveBeenCalled();
    expect(monitor.loaded()).toBeNull();

    idle();
    expect(load).toHaveBeenCalledTimes(1);
    await finishLoad();
    expect(init).toHaveBeenCalledExactlyOnceWith(sdk);
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  it("loads the SDK on the first interaction, once", async () => {
    const { monitor, load, target, idle, finishLoad } = setup();
    monitor.start();
    target.dispatchEvent(new Event("pointerdown"));
    target.dispatchEvent(new Event("keydown"));
    idle();
    expect(load).toHaveBeenCalledTimes(1);
    await finishLoad();
    idle();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("sends an error raised before the SDK loaded once it has loaded", async () => {
    const { monitor, load, target, finishLoad, init, sdk } = setup();
    monitor.start();
    const early = new Error("thrown before the SDK loaded");
    target.dispatchEvent(errorEvent(early));

    // The error itself starts the download: the visitor may be leaving.
    expect(load).toHaveBeenCalledTimes(1);
    expect(sdk.captureException).not.toHaveBeenCalled();

    await finishLoad();
    expect(sdk.captureException).toHaveBeenCalledExactlyOnceWith(
      early,
      UNHANDLED_ERROR
    );
    // Initialised before the buffered error is sent, so scrubbing applies.
    expect(init.mock.invocationCallOrder[0]).toBeLessThan(
      sdk.captureException.mock.invocationCallOrder[0] ?? 0
    );
  });

  it("sends an unhandled rejection and a message-only error from before the load", async () => {
    const { monitor, target, finishLoad, sdk } = setup();
    monitor.start();
    const reason = new Error("rejected early");
    target.dispatchEvent(rejectionEvent(reason));
    target.dispatchEvent(errorEvent(undefined, "Script error."));
    await finishLoad();
    expect(sdk.captureException.mock.calls).toEqual([
      [reason, UNHANDLED_REJECTION],
      ["Script error.", UNHANDLED_ERROR],
    ]);
  });

  it("delivers captureException calls made before and after the load", async () => {
    const { monitor, finishLoad, sdk } = setup();
    monitor.start();
    const before = new Error("caught before");
    const after = new Error("caught after");
    monitor.captureException(before, { tags: { area: "sign-in" } });
    await finishLoad();
    monitor.captureException(after, { tags: { area: "sign-in" } });
    expect(sdk.captureException.mock.calls).toEqual([
      [before, { tags: { area: "sign-in" } }],
      [after, { tags: { area: "sign-in" } }],
    ]);
  });

  it("leaves errors after the load to the SDK's own handlers", async () => {
    const { monitor, target, idle, finishLoad, sdk } = setup();
    monitor.start();
    idle();
    await finishLoad();
    target.dispatchEvent(errorEvent(new Error("after the load")));
    target.dispatchEvent(rejectionEvent(new Error("after the load")));
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  it("keeps errors raised before the settings arrive", async () => {
    const { monitor, load, target, ready, finishLoad, sdk } = setup({
      envReady: false,
    });
    monitor.start();
    const early = new Error("before the settings");
    target.dispatchEvent(errorEvent(early));
    expect(load).not.toHaveBeenCalled();

    ready();
    expect(load).toHaveBeenCalledTimes(1);
    await finishLoad();
    expect(sdk.captureException).toHaveBeenCalledExactlyOnceWith(
      early,
      UNHANDLED_ERROR
    );
  });

  it("loads and sends nothing when monitoring is off", () => {
    const { monitor, load, target, idle, init, sdk } = setup({
      enabled: false,
    });
    monitor.start();
    target.dispatchEvent(errorEvent(new Error("no DSN")));
    target.dispatchEvent(rejectionEvent(new Error("no DSN")));
    target.dispatchEvent(new Event("pointerdown"));
    monitor.captureException(new Error("no DSN"));
    idle();
    expect(load).not.toHaveBeenCalled();
    expect(init).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
    expect(monitor.loaded()).toBeNull();
  });

  it("drops errors raised before the settings said monitoring is off", () => {
    const { monitor, load, target, ready } = setup({
      enabled: false,
      envReady: false,
    });
    monitor.start();
    target.dispatchEvent(errorEvent(new Error("no DSN")));
    ready();
    expect(load).not.toHaveBeenCalled();
  });

  it("retries a failed download on the next error and keeps the buffer", async () => {
    const { monitor, load, target, failLoad, finishLoad, sdk } = setup();
    monitor.start();
    const first = new Error("first");
    const second = new Error("second");
    target.dispatchEvent(errorEvent(first));
    await failLoad(new Error("chunk failed to load"));
    expect(monitor.loaded()).toBeNull();

    target.dispatchEvent(errorEvent(second));
    expect(load).toHaveBeenCalledTimes(2);
    await finishLoad();
    expect(sdk.captureException.mock.calls).toEqual([
      [first, UNHANDLED_ERROR],
      [second, UNHANDLED_ERROR],
    ]);
  });

  it("stops retrying the download after a few failures", async () => {
    const { monitor, load, target, failLoad } = setup();
    monitor.start();
    for (let attempt = 0; attempt < MAX_LOAD_ATTEMPTS + 2; attempt += 1) {
      target.dispatchEvent(errorEvent(new Error(`error ${attempt}`)));
      if (attempt < MAX_LOAD_ATTEMPTS) {
        await failLoad(new Error("offline"));
      }
    }
    expect(load).toHaveBeenCalledTimes(MAX_LOAD_ATTEMPTS);
  });

  it("keeps only the first errors when many are raised before the load", async () => {
    const { monitor, target, finishLoad, sdk } = setup();
    monitor.start();
    for (let index = 0; index < MAX_BUFFERED_ERRORS + 5; index += 1) {
      target.dispatchEvent(errorEvent(new Error(`error ${index}`)));
    }
    await finishLoad();
    expect(sdk.captureException).toHaveBeenCalledTimes(MAX_BUFFERED_ERRORS);
    expect(sdk.captureException.mock.calls[0]?.[0]).toEqual(
      new Error("error 0")
    );
  });

  it("does nothing before start, and start is safe to call twice", async () => {
    const { monitor, load, target, finishLoad, sdk } = setup();
    monitor.captureException(new Error("before start"));
    monitor.start();
    monitor.start();
    target.dispatchEvent(errorEvent(new Error("once")));
    expect(load).toHaveBeenCalledTimes(1);
    await finishLoad();
    expect(sdk.captureException).toHaveBeenCalledTimes(1);
  });

  // Vitest fails the run on an unhandled rejection, so this also proves the
  // throwing init does not leave one behind.
  it("stops for good when init throws: no second init and nothing sent", async () => {
    const { monitor, load, target, deliverSdk, init, sdk } = setup();
    init.mockImplementation(() => {
      throw new Error("init failed half way");
    });
    monitor.start();
    target.dispatchEvent(errorEvent(new Error("before init")));
    await deliverSdk();
    expect(init).toHaveBeenCalledTimes(1);
    expect(monitor.loaded()).toBeNull();

    // Later errors, calls and interactions neither load nor init again.
    target.dispatchEvent(errorEvent(new Error("after init failed")));
    target.dispatchEvent(new Event("pointerdown"));
    monitor.captureException(new Error("caught after init failed"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(load).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledTimes(1);
    expect(sdk.captureException).not.toHaveBeenCalled();
  });

  it("still delivers the rest of the buffer when one send throws", async () => {
    const { monitor, target, finishLoad, sdk } = setup();
    const first = new Error("first");
    const poison = new Error("the SDK throws on this one");
    const last = new Error("last");
    sdk.captureException.mockImplementation((error) => {
      if (error === poison) throw new Error("capture failed");
    });
    monitor.start();
    target.dispatchEvent(errorEvent(first));
    target.dispatchEvent(errorEvent(poison));
    target.dispatchEvent(rejectionEvent(last));
    await finishLoad();
    expect(sdk.captureException.mock.calls).toEqual([
      [first, UNHANDLED_ERROR],
      [poison, UNHANDLED_ERROR],
      [last, UNHANDLED_REJECTION],
    ]);
    expect(monitor.loaded()).toBe(sdk);
  });
});
