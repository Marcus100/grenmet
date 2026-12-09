// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  createPunchOutbox,
  localStorageOutboxStore,
  type OutboxStore,
  type QueuedPunch,
  type SendResult,
} from "./punch-outbox";

function memoryStore(initial: QueuedPunch[] = []): OutboxStore & {
  saved: QueuedPunch[];
} {
  const store = {
    saved: initial,
    load: () => store.saved,
    save: (p: QueuedPunch[]) => {
      store.saved = p;
    },
  };
  return store;
}

function setup(send: (p: QueuedPunch) => Promise<SendResult>, online = false) {
  const state = { online };
  let n = 0;
  const store = memoryStore();
  const outbox = createPunchOutbox({
    store,
    send: vi.fn(send),
    now: () => new Date("2026-12-10T08:00:00.000Z"),
    newKey: () => `punch-key-${++n}`,
    isOnline: () => state.online,
  });
  return { state, store, outbox };
}

describe("punch outbox", () => {
  it("keeps an offline punch with key, device time and accuracy, and sends nothing", async () => {
    const { outbox, store } = setup(async () => ({ outcome: "sent" }));
    await outbox.enqueue({ token: "site-token-01", accuracyMeters: 12 });
    expect(store.saved).toEqual([
      {
        key: "punch-key-1",
        token: "site-token-01",
        deviceTime: "2026-12-10T08:00:00.000Z",
        accuracyMeters: 12,
        status: "pending",
      },
    ]);
  });

  it("sends an offline punch exactly once when the phone reconnects", async () => {
    const send = vi.fn(
      async (_p: QueuedPunch): Promise<SendResult> => ({
        outcome: "sent",
      })
    );
    const state = { online: false };
    const store = memoryStore();
    const outbox = createPunchOutbox({
      store,
      send,
      newKey: () => "punch-key-1",
      isOnline: () => state.online,
    });
    const stop = outbox.start();
    await outbox.enqueue({ token: "site-token-01", accuracyMeters: null });
    expect(send).not.toHaveBeenCalled();

    state.online = true;
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    await outbox.flush();
    await outbox.flush();
    window.dispatchEvent(new Event("online"));
    await outbox.flush();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0].key).toBe("punch-key-1");
    expect(store.saved).toEqual([]);
    stop();
  });

  it("does not send twice when flushes overlap", async () => {
    let release: (r: SendResult) => void = () => undefined;
    const { outbox, state } = setup(
      () =>
        new Promise<SendResult>((resolve) => {
          release = resolve;
        }),
      true
    );
    const first = outbox.enqueue({ token: "site-token-01", accuracyMeters: 5 });
    const second = outbox.flush();
    release({ outcome: "sent" });
    await Promise.all([first, second]);
    expect(outbox.list()).toEqual([]);
    expect(state.online).toBe(true);
  });

  it("keeps the punch and retries later when the send fails or the server cannot decide", async () => {
    const answers: Array<SendResult | Error> = [
      new Error("network"),
      { outcome: "retry" },
      { outcome: "sent" },
    ];
    const send = vi.fn(() => {
      const a = answers.shift();
      if (a instanceof Error) {
        return Promise.reject(a);
      }
      return Promise.resolve(a ?? { outcome: "sent" as const });
    });
    const { outbox } = setup(send, true);
    await outbox.enqueue({ token: "site-token-01", accuracyMeters: 5 });
    expect(outbox.list()).toHaveLength(1);
    await outbox.flush();
    expect(outbox.list()).toHaveLength(1);
    await outbox.flush();
    expect(outbox.list()).toEqual([]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("treats a duplicate answer as sent", async () => {
    const { outbox } = setup(async () => ({ outcome: "duplicate" }), true);
    await outbox.enqueue({ token: "site-token-01", accuracyMeters: 5 });
    expect(outbox.list()).toEqual([]);
  });

  it("keeps a refused punch as rejected, never retries it, and lets it be dismissed", async () => {
    const send = vi.fn(
      async (): Promise<SendResult> => ({
        outcome: "rejected",
        code: "no_shift",
      })
    );
    const { outbox } = setup(send, true);
    await outbox.enqueue({ token: "site-token-01", accuracyMeters: 5 });
    await outbox.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(outbox.list()[0]).toMatchObject({
      status: "rejected",
      rejectCode: "no_shift",
    });
    outbox.dismiss("punch-key-1");
    expect(outbox.list()).toEqual([]);
  });

  it("sends pending punches in the order they were made", async () => {
    const order: string[] = [];
    const { outbox, state } = setup((p) => {
      order.push(p.key);
      return Promise.resolve({ outcome: "sent" });
    });
    await outbox.enqueue({ token: "site-token-01", accuracyMeters: 1 });
    await outbox.enqueue({ token: "site-token-01", accuracyMeters: 2 });
    state.online = true;
    await outbox.flush();
    expect(order).toEqual(["punch-key-1", "punch-key-2"]);
  });

  it("survives a reload: a new outbox on the same store replays the punch once", async () => {
    const backing = new Map<string, string>();
    const storage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => void backing.set(k, v),
    };
    const first = createPunchOutbox({
      store: localStorageOutboxStore("t", storage),
      send: async () => ({ outcome: "sent" }),
      isOnline: () => false,
    });
    await first.enqueue({ token: "site-token-01", accuracyMeters: 3 });

    const send = vi.fn(async (): Promise<SendResult> => ({ outcome: "sent" }));
    const second = createPunchOutbox({
      store: localStorageOutboxStore("t", storage),
      send,
      isOnline: () => true,
    });
    await second.flush();
    await second.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("ignores damaged stored data", () => {
    const store = localStorageOutboxStore("t", {
      getItem: () => '[{"key":1},"x"]',
      setItem: () => undefined,
    });
    expect(store.load()).toEqual([]);
  });
});
