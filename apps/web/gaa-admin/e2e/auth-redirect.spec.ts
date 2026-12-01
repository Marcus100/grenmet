import { expect, test } from "@playwright/test";

// Requires: pnpm dev:web:gaa-admin running. The assertions stop at the first
// redirect hop. Since #2135, /signin answers like /auth/start in one hop: a
// redirect to the auth app's /continue plus the state cookie (Path=/auth).

const TEMPORARY_REDIRECT = 307;
const STATE_SHAPE = /^[A-Za-z0-9_-]+$/u;

test.describe("unauthenticated visitors", () => {
  test("the home page redirects to sign-in and remembers where they were", async ({
    request,
  }) => {
    const response = await request.get("/", { maxRedirects: 0 });

    expect(response.status()).toBe(TEMPORARY_REDIRECT);
    expect(response.headers().location).toBe("/signin?returnTo=%2F");
  });

  test("a deep link keeps its path in returnTo", async ({ request }) => {
    const response = await request.get("/hr/forms", { maxRedirects: 0 });

    expect(response.status()).toBe(TEMPORARY_REDIRECT);
    expect(response.headers().location).toBe("/signin?returnTo=%2Fhr%2Fforms");
  });

  test("sign-in goes straight to the auth app with a state cookie", async ({
    request,
  }) => {
    const response = await request.get("/signin?returnTo=%2F", {
      maxRedirects: 0,
    });

    expect(response.status()).toBe(TEMPORARY_REDIRECT);
    const location = new URL(response.headers().location ?? "");
    expect(location.pathname).toBe("/continue");
    expect(location.searchParams.get("state")).toMatch(STATE_SHAPE);
    expect(response.headers()["set-cookie"]).toContain("Path=/auth");
  });

  test("an expired hand-off stays on sign-in instead of looping back to auth", async ({
    request,
  }) => {
    const response = await request.get("/signin?sign_in=expired", {
      maxRedirects: 0,
    });

    expect(response.status()).toBe(200);
    expect(response.headers().location).toBeUndefined();
    expect(response.headers()["set-cookie"]).toBeUndefined();
    expect(await response.text()).toContain("Sign-in did not finish");
  });
});
