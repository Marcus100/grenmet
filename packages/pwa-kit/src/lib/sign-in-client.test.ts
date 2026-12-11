// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
  buildContinueUrl,
  createChallenge,
  type PendingStorage,
  RedeemError,
  readCallback,
  redeemCode,
  startSignIn,
} from "./sign-in-client";

const TOKEN = /^[A-Za-z0-9_-]{43}$/u;

const config = {
  app: "salesbus",
  authUrl: "https://auth.barrels.gd",
  redirectUri: "https://salesbus.barrels.gd/auth/return",
};

function memoryStorage(): PendingStorage & { size: () => number } {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
    size: () => map.size,
  };
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier)
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

describe("createChallenge", () => {
  it("makes an RFC 7636 verifier and its S256 challenge, fresh each time", async () => {
    const one = await createChallenge();
    const two = await createChallenge();
    expect(one.verifier).toMatch(TOKEN);
    expect(one.challenge).toMatch(TOKEN);
    expect(one.challenge).toBe(await s256(one.verifier));
    expect(one.state.length).toBeGreaterThanOrEqual(16);
    expect(two.verifier).not.toBe(one.verifier);
    expect(two.state).not.toBe(one.state);
  });
});

describe("startSignIn", () => {
  it("keeps verifier and state, and sends only the challenge to auth", async () => {
    const storage = memoryStorage();
    const navigate = vi.fn();
    await startSignIn(config, storage, navigate);
    const url = new URL(navigate.mock.calls[0]?.[0] as string);
    expect(url.origin).toBe("https://auth.barrels.gd");
    expect(url.pathname).toBe("/continue");
    expect(url.searchParams.get("app")).toBe("salesbus");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe(config.redirectUri);
    const stored = JSON.parse(
      storage.getItem("barrels:sign-in:pending") as string
    );
    expect(url.searchParams.get("state")).toBe(stored.state);
    expect(url.searchParams.get("code_challenge")).toBe(
      await s256(stored.verifier)
    );
    expect(url.toString()).not.toContain(stored.verifier);
  });
});

describe("buildContinueUrl", () => {
  it("builds the handoff address", () => {
    const url = buildContinueUrl(config, { challenge: "c", state: "s" });
    expect(url).toContain("https://auth.barrels.gd/continue?app=salesbus");
  });
});

describe("readCallback", () => {
  async function pending() {
    const storage = memoryStorage();
    const navigate = vi.fn();
    await startSignIn(config, storage, navigate);
    const state = new URL(
      navigate.mock.calls[0]?.[0] as string
    ).searchParams.get("state") as string;
    return { state, storage };
  }

  it("returns the code and verifier when state matches, once", async () => {
    const { state, storage } = await pending();
    const back = `${config.redirectUri}?code=one-use&state=${state}`;
    const result = readCallback(back, storage);
    expect(result).toMatchObject({ code: "one-use", kind: "code", state });
    expect(storage.size()).toBe(0);
    expect(readCallback(back, storage)).toEqual({ kind: "invalid" });
  });

  it("refuses a state mismatch and still ends the attempt", async () => {
    const { storage } = await pending();
    const result = readCallback(
      `${config.redirectUri}?code=one-use&state=other`,
      storage
    );
    expect(result).toEqual({ kind: "invalid" });
    expect(storage.size()).toBe(0);
  });

  it("refuses a return with no state, no pending attempt, or an error", async () => {
    const { storage } = await pending();
    expect(readCallback(`${config.redirectUri}?code=x`, storage)).toEqual({
      kind: "invalid",
    });
    expect(
      readCallback(`${config.redirectUri}?code=x&state=y`, memoryStorage())
    ).toEqual({ kind: "invalid" });
    const second = await pending();
    expect(
      readCallback(`${config.redirectUri}?error=access_denied`, second.storage)
    ).toEqual({ kind: "invalid" });
  });

  it("ignores a page load that is not a sign-in return", () => {
    expect(readCallback(config.redirectUri, memoryStorage())).toEqual({
      kind: "none",
    });
  });

  it("treats damaged storage as no pending attempt", () => {
    const storage = memoryStorage();
    storage.setItem("barrels:sign-in:pending", "{not json");
    expect(
      readCallback(`${config.redirectUri}?code=x&state=y`, storage)
    ).toEqual({ kind: "invalid" });
  });
});

describe("redeemCode", () => {
  const input = {
    apiUrl: "https://api.barrels.gd/api/v1",
    code: "one-use",
    config,
    parse: (json: unknown) => json as { session_token: string },
    state: "state-value",
    verifier: "v".repeat(43),
  };

  it("posts code, verifier, state and redirect URI with no secret", async () => {
    const fetcher = vi.fn(async () => Response.json({ session_token: "t" }));
    const result = await redeemCode({ ...input, fetcher });
    expect(result).toEqual({ session_token: "t" });
    const [url, init] = fetcher.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://api.barrels.gd/api/v1/auth/apps/salesbus/handoff/redeem"
    );
    expect(JSON.parse(init.body as string)).toEqual({
      code: "one-use",
      code_verifier: input.verifier,
      redirect_uri: config.redirectUri,
      state: "state-value",
    });
    expect(init.body as string).not.toContain("client_secret");
  });

  it("throws a RedeemError carrying only the status", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 400 }));
    const error = await redeemCode({ ...input, fetcher }).catch(
      (caught: unknown) => caught
    );
    expect(error).toBeInstanceOf(RedeemError);
    expect((error as RedeemError).status).toBe(400);
  });
});
