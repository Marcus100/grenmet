// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BUSINESS_STORAGE_KEY,
  browserLocalStorage,
  type EndReason,
  parseLogin,
  SESSION_STORAGE_KEY,
  type SessionStorageLike,
  VanSession,
} from "@/lib/session";
import {
  countCalls,
  json,
  loginBody,
  ORIGIN,
  routeFetch,
} from "@/test/van-fetch";

const REFRESH = "POST /api/v1/auth/sessions/refresh";
const LOGOUT = "POST /api/v1/auth/sessions/logout";

/** A Map-backed sessionStorage stand-in. */
function fakeStorage(): SessionStorageLike & {
  readonly map: Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function sessionWith(storage: SessionStorageLike | null) {
  return new VanSession({ origin: ORIGIN, storage, now: () => Date.now() });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("VanSession storage", () => {
  it("keeps the session token in the injected storage (localStorage in the browser)", () => {
    const storage = fakeStorage();
    const session = sessionWith(storage);

    session.adopt(parseLogin(loginBody({ sessionToken: "s-1" })));
    session.chooseBusiness("biz-1");

    expect(storage.map.get(SESSION_STORAGE_KEY)).toBe("s-1");
    expect(storage.map.get(BUSINESS_STORAGE_KEY)).toBe("biz-1");
    expect(session.personEmail()).toBe("organiser@example.test");
    expect(window.sessionStorage.length).toBe(0);
  });

  it("reads a session token left by an earlier load of this tab", () => {
    const storage = fakeStorage();
    storage.setItem(SESSION_STORAGE_KEY, "kept");

    expect(sessionWith(storage).hasSession()).toBe(true);
    expect(sessionWith(null).hasSession()).toBe(false);
  });

  it("uses the browser's localStorage, so the session outlives the tab (ADR-0086)", () => {
    expect(browserLocalStorage()).toBe(window.localStorage);
  });
});

describe("parseLogin", () => {
  it("refuses an answer that does not match the schema", () => {
    expect(() => parseLogin({ nope: true })).toThrow();
  });
});

describe("VanSession refresh", () => {
  it("replaces the stored token and shares one request between callers", async () => {
    const storage = fakeStorage();
    const session = sessionWith(storage);
    session.adopt(
      parseLogin(loginBody({ sessionToken: "old", accessExpiresInMs: 1000 }))
    );
    const spy = routeFetch({
      [REFRESH]: () =>
        json(200, loginBody({ sessionToken: "new", accessToken: "access-2" })),
    });

    await Promise.all([session.refresh(null), session.refresh(null)]);

    expect(countCalls(spy, REFRESH)).toBe(1);
    expect(storage.map.get(SESSION_STORAGE_KEY)).toBe("new");
  });

  it("returns to sign-in when the server refuses the session", async () => {
    const storage = fakeStorage();
    const session = sessionWith(storage);
    session.adopt(parseLogin(loginBody({ sessionToken: "gone" })));
    routeFetch({ [REFRESH]: () => json(401, { detail: "no" }) });
    const reasons: EndReason[] = [];
    session.onEnded((reason) => reasons.push(reason));

    await expect(session.refresh(null)).rejects.toThrow();

    expect(session.hasSession()).toBe(false);
    expect(storage.map.has(SESSION_STORAGE_KEY)).toBe(false);
    expect(reasons).toEqual(["expired"]);
  });

  it("keeps the session when there is no signal, then ends it as dropped", async () => {
    const storage = fakeStorage();
    const session = sessionWith(storage);
    session.adopt(parseLogin(loginBody({ sessionToken: "maybe" })));
    const reasons: EndReason[] = [];
    session.onEnded((reason) => reasons.push(reason));
    routeFetch({ [REFRESH]: () => Promise.reject(new TypeError("offline")) });

    await expect(session.refresh(null)).rejects.toThrow();
    expect(session.hasSession()).toBe(true);

    routeFetch({ [REFRESH]: () => json(401, {}) });
    await expect(session.refresh(null)).rejects.toThrow();
    expect(reasons).toEqual(["dropped"]);
  });
});

describe("VanSession sign-out", () => {
  it("revokes on the server and clears the tab even when that call fails", async () => {
    const storage = fakeStorage();
    const session = sessionWith(storage);
    session.adopt(parseLogin(loginBody({ sessionToken: "bye" })));
    session.chooseBusiness("biz-1");
    routeFetch({ [LOGOUT]: () => json(500, {}) });

    await session.signOut();

    expect(session.hasSession()).toBe(false);
    expect(storage.map.size).toBe(0);
  });
});
