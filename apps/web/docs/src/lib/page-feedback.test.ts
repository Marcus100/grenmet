import { afterEach, describe, expect, it, vi } from "vitest";
import { submitPageFeedback } from "@/lib/page-feedback";

const API = "https://api.staging.barrels.gd";
const input = { pagePath: "/quickstart", helpful: true };

function respond(status: number, body: unknown = { ok: true }) {
  const fetchMock = vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function requestOf(fetchMock: ReturnType<typeof respond>): Request {
  const first = fetchMock.mock.calls[0]?.[0];
  if (!(first instanceof Request)) {
    throw new Error("expected fetch to receive a Request");
  }
  return first;
}

describe("submitPageFeedback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts straight to the build-time API origin, not to this site", async () => {
    const fetchMock = respond(202);
    await expect(submitPageFeedback({ apiUrl: API, input })).resolves.toEqual({
      ok: true,
    });
    const request = requestOf(fetchMock);
    expect(request.method).toBe("POST");
    expect(request.url).toBe(`${API}/api/v1/feedback`);
    expect(request.credentials).toBe("same-origin");
  });

  it("sends the site key, page path and answer, and no personal data", async () => {
    const fetchMock = respond(202);
    await submitPageFeedback({
      apiUrl: API,
      input: { ...input, helpful: false, turnstileToken: "token-from-widget" },
    });
    const sent = (await requestOf(fetchMock).json()) as Record<string, unknown>;
    expect(sent).toEqual({
      site: "docs",
      page_path: "/quickstart",
      helpful: false,
      comment: null,
      turnstile_token: "token-from-widget",
    });
  });

  it("maps a refused verification to a reader message", async () => {
    respond(400, { detail: "bad token" });
    await expect(submitPageFeedback({ apiUrl: API, input })).resolves.toEqual({
      ok: false,
      message: "Verification failed. Please try again.",
    });
  });

  it("maps rate limiting to a reader message", async () => {
    respond(429, { detail: "slow down" });
    await expect(submitPageFeedback({ apiUrl: API, input })).resolves.toEqual({
      ok: false,
      message: "Too many answers. Please try again shortly.",
    });
  });

  it("maps a server error to a generic message", async () => {
    respond(503, { detail: "down" });
    await expect(submitPageFeedback({ apiUrl: API, input })).resolves.toEqual({
      ok: false,
      message: "We could not save your feedback.",
    });
  });

  it("throws network failures so the form can report them", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.reject(new TypeError("Failed to fetch"))
      )
    );
    await expect(submitPageFeedback({ apiUrl: API, input })).rejects.toThrow(
      "Failed to fetch"
    );
  });
});
