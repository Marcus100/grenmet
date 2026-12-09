/**
 * The seeded accounts the journeys sign in as. Each Playwright worker uses its
 * own, picked by `parallelIndex`, so two workers never share a session or
 * spend each other's authenticator step. This file imports nothing at run time.
 */

export interface E2eAccount {
  email: string;
  password: string;
  /** Base32 authenticator secret, when the account has two-step verification on. */
  totpSecret?: string;
}

type Env = Record<string, string | undefined>;

// The placeholders scripts/verification/e2e-api.sh seeds in a local database.
const LOCAL_EMAIL = "admin@example.com";
const LOCAL_PASSWORD = "changethis";

const LOCAL_API_URL = "http://127.0.0.1:8000/api/v1";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True when the API URL points at this machine. */
export function isLoopbackApi(apiUrl: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(apiUrl).hostname);
  } catch {
    return false;
  }
}

function isAccount(value: unknown): value is E2eAccount {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.email === "string" &&
    record.email !== "" &&
    typeof record.password === "string" &&
    record.password !== "" &&
    (record.totpSecret === undefined || typeof record.totpSecret === "string")
  );
}

/**
 * The account pool, first match wins:
 * 1. `E2E_ACCOUNTS`: a JSON array of `{ email, password, totpSecret? }`, one
 *    per worker (staging reads it from a repository secret; never printed).
 * 2. `STAGING_E2E_EMAIL` / `STAGING_E2E_PASSWORD` / `STAGING_E2E_TOTP_SECRET`:
 *    one account (the existing staging variables, #933, #2899).
 * 3. `FIRST_SUPERUSER` / `FIRST_SUPERUSER_PASSWORD`, or the local placeholders
 *    the API seeds in CI and on a developer machine. Only while `E2E_API_URL`
 *    (default: the local API) is loopback; otherwise it throws.
 */
export function accountPool(env: Env): E2eAccount[] {
  const listed = env.E2E_ACCOUNTS;
  if (listed) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(listed);
    } catch {
      throw new Error("E2E_ACCOUNTS is not valid JSON.");
    }
    if (
      !(Array.isArray(parsed) && parsed.length > 0 && parsed.every(isAccount))
    ) {
      throw new Error(
        "E2E_ACCOUNTS must be a non-empty JSON array of { email, password, totpSecret? }."
      );
    }
    return parsed.map(({ email, password, totpSecret }) => ({
      email,
      password,
      ...(totpSecret ? { totpSecret } : {}),
    }));
  }
  if (env.STAGING_E2E_EMAIL && env.STAGING_E2E_PASSWORD) {
    return [
      {
        email: env.STAGING_E2E_EMAIL,
        password: env.STAGING_E2E_PASSWORD,
        ...(env.STAGING_E2E_TOTP_SECRET
          ? { totpSecret: env.STAGING_E2E_TOTP_SECRET }
          : {}),
      },
    ];
  }
  if (!isLoopbackApi(env.E2E_API_URL || LOCAL_API_URL)) {
    throw new Error(
      "No e2e account is configured for a non-local API. Set E2E_ACCOUNTS (or the STAGING_E2E_* variables); the seeded superuser is only used against localhost, 127.0.0.1 or [::1]."
    );
  }
  return [
    {
      email: env.FIRST_SUPERUSER || LOCAL_EMAIL,
      password: env.FIRST_SUPERUSER_PASSWORD || LOCAL_PASSWORD,
    },
  ];
}

/** The account for one worker. Fails loudly instead of sharing an account. */
export function accountForWorker(
  pool: readonly E2eAccount[],
  parallelIndex: number
): E2eAccount {
  const account = pool[parallelIndex];
  if (!account) {
    throw new Error(
      `Worker ${parallelIndex} has no account: the pool holds ${pool.length}. Run with --workers=${pool.length} or add accounts to E2E_ACCOUNTS.`
    );
  }
  return account;
}
