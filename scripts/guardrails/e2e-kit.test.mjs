// Unit tests for the shared Playwright kit (tests/kit, #1259). Node 24 runs
// the TypeScript files directly; only the kit files that import nothing at run
// time are loaded here (totp, accounts, data, storage-state).
import assert from "node:assert/strict";
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { accountForWorker, accountPool } from "../../tests/kit/accounts.ts";
import { createDataFactory, newRunId } from "../../tests/kit/data.ts";
import {
  declinedConsent,
  sessionStorageState,
} from "../../tests/kit/storage-state.ts";
import { claimTotp, totpCode } from "../../tests/kit/totp.ts";

const NOT_BASE32 = /not base32/u;
const FIVE_BITS = /.{1,5}/gu;
const NON_LOCAL = /non-local API/u;
const NO_FREE_STEP = /No free authenticator step/u;
const NON_EMPTY = /non-empty/u;
const NOT_JSON = /not valid JSON/u;
const NO_ACCOUNT = /Worker 2 has no account/u;
const VALID_EMAIL = /^[a-z0-9-]+@example\.com$/u;
const SLUG = /^hair-beauty-run-7-\d+$/u;
const NOT_A_DATE = /not a date/u;
const CI_RUN_ID = /^123-[0-9a-f]{6}$/u;

// Built at run time so no key-shaped literal sits in the file.
function base32(text) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...Buffer.from(text)]
    .map((byte) => byte.toString(2).padStart(8, "0"))
    .join("");
  return (bits.match(FIVE_BITS) ?? [])
    .map((chunk) => alphabet[Number.parseInt(chunk.padEnd(5, "0"), 2)])
    .join("");
}

// RFC 6238 appendix B: the SHA-1 secret "12345678901234567890", 8 digits there,
// the last 6 here.
const RFC_SECRET = base32("12345678901234567890");

test("totpCode matches the RFC 6238 vectors", () => {
  assert.equal(totpCode(RFC_SECRET, 59_000), "287082");
  assert.equal(totpCode(RFC_SECRET, 1_111_111_109_000), "081804");
  assert.equal(totpCode(RFC_SECRET, 1_234_567_890_000), "005924");
  assert.throws(() => totpCode("not*base32"), NOT_BASE32);
});

test("claimTotp never hands out the same step twice", async () => {
  const root = await mkdtemp(join(tmpdir(), "e2e-kit-totp-"));
  // Step 100 starts at 3_000_000 ms. The clock reads 3_005_000 (25 s left),
  // then stays in that step for the second claim, which must wait for step 101.
  const clock = [3_005_000, 3_006_000, 3_031_000];
  const waits = [];
  const options = {
    root,
    now: () => clock.shift() ?? 3_031_000,
    onWait: (ms) => waits.push(ms),
    sleep: () => Promise.resolve(),
  };
  const first = await claimTotp(RFC_SECRET, options);
  const second = await claimTotp(RFC_SECRET, options);
  assert.equal(first, totpCode(RFC_SECRET, 3_005_000));
  assert.equal(second, totpCode(RFC_SECRET, 3_031_000));
  assert.notEqual(first, second);
  assert.equal(waits.length, 1);
  const [folder] = await readdir(join(root, "grenmet-staging-totp"));
  assert.deepEqual(
    (await readdir(join(root, "grenmet-staging-totp", folder))).sort(),
    ["100", "101"]
  );
});

test("accountPool reads the list, then the staging variables, then the local seed", () => {
  const listed = JSON.stringify([
    { email: "a@example.com", password: "pw-one-aaaa" },
    { email: "b@example.com", password: "pw-two-bbbb", totpSecret: "AAAA" },
  ]);
  const pool = accountPool({ E2E_ACCOUNTS: listed });
  assert.deepEqual(
    pool.map((account) => account.email),
    ["a@example.com", "b@example.com"]
  );
  assert.equal(pool[0].totpSecret, undefined);
  assert.equal(pool[1].totpSecret, "AAAA");

  assert.deepEqual(
    accountPool({
      STAGING_E2E_EMAIL: "s@example.com",
      STAGING_E2E_PASSWORD: "p",
    }),
    [{ email: "s@example.com", password: "p" }]
  );
  assert.deepEqual(accountPool({}), [
    { email: "admin@example.com", password: "changethis" },
  ]);
  assert.throws(() => accountPool({ E2E_ACCOUNTS: "[]" }), NON_EMPTY);
  assert.throws(
    () => accountPool({ E2E_API_URL: "https://api.staging.barrels.gd/api/v1" }),
    NON_LOCAL
  );
  for (const url of ["http://localhost:8000", "http://[::1]:8000/api/v1"]) {
    assert.equal(accountPool({ E2E_API_URL: url }).length, 1);
  }
  assert.throws(() => accountPool({ E2E_ACCOUNTS: "{" }), NOT_JSON);
});

test("accountForWorker gives each worker its own account and refuses to share", () => {
  const pool = accountPool({
    E2E_ACCOUNTS: JSON.stringify([
      { email: "a@example.com", password: "pw-one-aaaa" },
      { email: "b@example.com", password: "pw-two-bbbb" },
    ]),
  });
  assert.equal(accountForWorker(pool, 0).email, "a@example.com");
  assert.equal(accountForWorker(pool, 1).email, "b@example.com");
  assert.throws(() => accountForWorker(pool, 2), NO_ACCOUNT);
});

test("the data factory makes unique, valid values that carry the run id", () => {
  const data = createDataFactory("run-7");
  const emails = new Set([data.email(), data.email(), data.email("Jane Doe")]);
  assert.equal(emails.size, 3);
  for (const email of emails) {
    assert.match(email, VALID_EMAIL);
    assert.ok(email.includes("run-7"));
  }
  assert.match(data.slug("Hair & Beauty!"), SLUG);
  assert.notEqual(data.name(), data.name());
  assert.notEqual(newRunId({}), newRunId({}));
  assert.match(newRunId({ GITHUB_RUN_ID: "123" }), CI_RUN_ID);
});

test("sessionStorageState builds the host-only HttpOnly session cookie", () => {
  const consent = declinedConsent("http://localhost:3000", 0);
  const state = sessionStorageState({
    cookieName: "auth_session",
    sessionToken: "token-value",
    expiresAt: "2030-01-01T00:00:00Z",
    origin: "http://localhost:3000",
    origins: [consent],
  });
  assert.deepEqual(state.cookies, [
    {
      name: "auth_session",
      value: "token-value",
      domain: "localhost",
      path: "/",
      expires: 1_893_456_000,
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
    },
  ]);
  assert.deepEqual(state.origins, [consent]);
  assert.equal(
    sessionStorageState({
      cookieName: "c",
      sessionToken: "t",
      expiresAt: "2030-01-01T00:00:00Z",
      origin: "https://auth.staging.barrels.gd",
    }).cookies[0].secure,
    true
  );
  assert.throws(
    () =>
      sessionStorageState({
        cookieName: "c",
        sessionToken: "t",
        expiresAt: "never",
        origin: "http://localhost:3000",
      }),
    NOT_A_DATE
  );
});

test("claimTotp gives up after a bounded number of waits", async () => {
  const root = await mkdtemp(join(tmpdir(), "e2e-kit-totp-"));
  // The clock never leaves step 100, whose claim file exists after the first call.
  const options = {
    root,
    now: () => 3_005_000,
    sleep: () => Promise.resolve(),
    maxWaits: 2,
  };
  await claimTotp(RFC_SECRET, options);
  await assert.rejects(claimTotp(RFC_SECRET, options), NO_FREE_STEP);
});
