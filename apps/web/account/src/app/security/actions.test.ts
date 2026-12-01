import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cookie: vi.fn(),
  exchange: vi.fn(),
  client: vi.fn(),
  security: vi.fn(),
}));
vi.mock("@barrelsgd/auth", () => ({ isAuthApiError: () => false }));
vi.mock("@barrelsgd/auth/server", () => ({
  authApiFetch: vi.fn(),
  clearSessionCookie: vi.fn(),
  exchangeSessionForAccessToken: mocks.exchange,
  logoutAllSessions: vi.fn(),
  readSessionCookie: mocks.cookie,
}));
vi.mock("@barrelsgd/api-client", () => ({
  createClient: mocks.client,
  authGetAccountSecurity: mocks.security,
  authReplaceRecoveryCodes: vi.fn(),
  authRevokeSecuritySession: vi.fn(),
  authTwofaActivate: vi.fn(),
  authTwofaDisable: vi.fn(),
  authTwofaSetup: vi.fn(),
  authUpdatePasswordMe: vi.fn(),
}));
vi.mock("@/lib/auth-config", () => ({
  getAuthConfig: () => ({
    authApiBaseUrl: "http://api",
    authApiPrefix: "/api/v1",
  }),
  getSignedOutUrl: () => "http://auth.test/signed-out?app=account",
}));
vi.mock("@/lib/report-error", () => ({ reportError: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookie.mockResolvedValue("session-token");
  mocks.security.mockReturnValue({ unwrap: async () => ({ sessions: [] }) });
});

import { loadSecurity } from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cookie.mockResolvedValue("owned-session");
  mocks.client.mockImplementation(() => ({
    interceptors: { request: { use: vi.fn() }, error: { use: vi.fn() } },
  }));
  mocks.security.mockReturnValue({
    unwrap: () => Promise.resolve({ totp_enabled: true }),
  });
});
it("reports session proof separately from enrolment and uses only that session's token", async () => {
  mocks.exchange.mockResolvedValueOnce({
    access_token: "first-user-token",
    session: { mfa_verified_at: null },
  });
  expect((await loadSecurity()).current_session_mfa_verified).toBe(false);
  mocks.exchange.mockResolvedValueOnce({
    access_token: "second-user-token",
    session: { mfa_verified_at: "2026-10-07T12:00:00Z" },
  });
  expect((await loadSecurity()).current_session_mfa_verified).toBe(true);
  expect(mocks.exchange).toHaveBeenCalledTimes(2);
  expect(
    mocks.client.mock.calls.map(([config]) => config.headers.Authorization)
  ).toEqual(["Bearer first-user-token", "Bearer second-user-token"]);
});

it("asks the user to wait when a security route is rate limited, and keeps the generic message otherwise", async () => {
  const errorUse = vi.fn();
  mocks.client.mockImplementation(() => ({
    interceptors: { request: { use: vi.fn() }, error: { use: errorUse } },
  }));
  mocks.exchange.mockResolvedValueOnce({
    access_token: "limited-user-token",
    session: { mfa_verified_at: null },
  });
  await loadSecurity();
  const handler = errorUse.mock.calls[0]?.[0] as (error: {
    status: number;
  }) => never;
  // A lockout lasts longer than a minute, so the copy must not promise one.
  expect(() => handler({ status: 429 })).toThrow(
    "Too many attempts. Wait a few minutes and try again."
  );
  expect(() => handler({ status: 500 })).toThrow(
    "Unable to update security settings. Check your code and try again."
  );
});
