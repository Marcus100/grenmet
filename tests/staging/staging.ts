import { createHash, createHmac } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as base, expect, type Page } from "@playwright/test";

/**
 * Shared fixtures for the staging journeys. playwright.config.ts reads the
 * environment once and passes it in as options, so specs never read it and no
 * helper prints a credential. Hosts are always on the staging domain.
 */
export interface StagingAccount {
  email: string;
  password: string;
  totpSecret?: string;
}

export interface StagingOptions {
  /**
   * The signed-in journeys' test account; undefined skips them. `totpSecret` is
   * the base32 authenticator secret when the account has two-step verification
   * on (#2899); never printed.
   */
  account: StagingAccount | undefined;
  /** The staging basic-auth gate, for browser contexts a spec opens itself. */
  basicAuth: { username: string; password: string } | undefined;
  /**
   * The Printix rehearsal (#2802): set only when PRINTIX_REHEARSAL=1. The files
   * hold the emailed sign-in code and the authenticator secret; never printed.
   */
  printixRehearsal:
    | {
        emailCodeFile: string;
        totpFile: string;
        /** PRINTIX_SECOND_GATE_BROWSER: "webkit" (default) or "chromium". */
        secondGateBrowser: "webkit" | "chromium";
      }
    | undefined;
  /** "staging.barrels.gd" unless a rehearsal overrides it. */
  stagingDomain: string;
}

export const test = base.extend<StagingOptions>({
  account: [undefined, { option: true }],
  stagingDomain: ["staging.barrels.gd", { option: true }],
  basicAuth: [undefined, { option: true }],
  printixRehearsal: [undefined, { option: true }],
});

export { expect } from "@playwright/test";

export function host(domain: string, app: string, path = "/"): string {
  return `https://${app}.${domain}${path}`;
}

/**
 * Collects uncaught page errors while a journey runs; a journey fails on any.
 * Console warnings are not errors and are ignored.
 */
export function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 200)));
  return errors;
}

/** Images that finished loading but have no pixels (a broken src). */
export function brokenImages(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.images]
      .filter(
        (image) =>
          image.complete && image.naturalWidth === 0 && image.loading !== "lazy"
      )
      .map((image) => image.currentSrc.slice(0, 120))
  );
}

const MORE_WAYS = /more ways to sign in/iu;
const WITH_PASSWORD = /sign in with a password/iu;
const PASSWORD_HEADING = /^sign in to /iu;
const EMAIL = /email/iu;
const PASSWORD = /password/iu;
const SIGN_IN = /^sign in$/iu;

/**
 * Opens the password form from the one-screen sign-in. For about 150 ms after
 * the "Sign in with a password" link, text typed into Email is lost (#2796), so
 * wait for the "Sign in to ..." heading (the app name, or "your account") and an enabled Email box before returning.
 */
export async function openPasswordSignIn(page: Page): Promise<void> {
  await page.getByText(MORE_WAYS).click();
  await page.getByRole("link", { name: WITH_PASSWORD }).click();
  await expect(
    page.getByRole("heading", { name: PASSWORD_HEADING })
  ).toBeVisible();
  await expect(page.getByLabel(EMAIL).first()).toBeEnabled();
  // Only the password view has this field; the code-first view also has Email.
  await expect(page.getByLabel(PASSWORD).first()).toBeVisible();
}

/**
 * Signs in by password from the sign-in page and clicks Sign in. Confirms the
 * Email value stuck before submitting, so a lost keystroke fails here, not as
 * a browser "fill out this field" tooltip. When the account has two-step
 * verification on, enters a fresh authenticator code (#2899).
 */
export async function signInWithPassword(
  page: Page,
  account: StagingAccount
): Promise<void> {
  await openPasswordSignIn(page);
  const email = page.getByLabel(EMAIL).first();
  await email.fill(account.email);
  await expect(email).toHaveValue(account.email);
  await page.getByLabel(PASSWORD).first().fill(account.password);
  // Retries, so a late reset of the form is caught before submitting.
  await expect(email).toHaveValue(account.email);
  await page.getByRole("button", { name: SIGN_IN }).click();
  if (account.totpSecret) {
    await enterAuthenticatorCode(page, account.totpSecret);
  }
}

/**
 * Waits for the authenticator step after a password, or for the redirect away
 * from the auth host when the account was not asked for a code. Fails when
 * neither happens within STEP_TIMEOUT_MS.
 */
async function enterAuthenticatorCode(
  page: Page,
  secret: string
): Promise<void> {
  const field = page.getByLabel(AUTHENTICATOR_CODE);
  const asked = await Promise.race([
    field
      .waitFor({ state: "visible", timeout: STEP_TIMEOUT_MS })
      .then(() => true),
    page
      .waitForURL((url) => !url.hostname.startsWith("auth."), {
        timeout: STEP_TIMEOUT_MS,
      })
      .then(() => false),
  ]);
  if (!asked) {
    return;
  }
  // Each wait for an unused step is added to the test's time limit.
  const code = await claimTotp(secret, (ms) =>
    test.info().setTimeout(test.info().timeout + ms)
  );
  await field.fill(code);
  await page.getByRole("button", { name: VERIFY_AND_SIGN_IN }).click();
}

/**
 * A code from a 30-second step no other sign-in of this run has used. The server
 * refuses a code from a step it already accepted (replay protection, #2917),
 * and the journeys sign in several times from two workers, so each sign-in
 * claims its step with a file only one process can create.
 */
export async function claimTotp(
  secret: string,
  onWait: (ms: number) => void = () => undefined
): Promise<string> {
  const folder = join(
    tmpdir(),
    "grenmet-staging-totp",
    createHash("sha256").update(secret).digest("hex").slice(0, 12)
  );
  await mkdir(folder, { recursive: true });
  while (true) {
    const nowMs = Date.now();
    const step = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
    const left = (step + 1) * TOTP_STEP_SECONDS * 1000 - nowMs;
    if (left > FRESH_MARGIN_MS) {
      try {
        await writeFile(join(folder, String(step)), "", { flag: "wx" });
        return totpCode(secret, nowMs);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }
      }
    }
    onWait(left + 500);
    await sleep(left + 500);
  }
}

const TOTP_STEP_SECONDS = 30;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const AUTHENTICATOR_CODE = /^authenticator code$/iu;
const VERIFY_AND_SIGN_IN = /^verify and sign in$/iu;
const STEP_TIMEOUT_MS = 15_000;
const FRESH_MARGIN_MS = 3000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** RFC 6238: SHA-1, 30 second steps, 6 digits. The secret is base32. */
export function totpCode(base32Secret: string, nowMs = Date.now()): string {
  const clean = base32Secret.replace(/[\s=-]/gu, "").toUpperCase();
  let bits = "";
  for (const char of clean) {
    const value = BASE32.indexOf(char);
    if (value < 0) {
      throw new Error("The authenticator secret is not base32.");
    }
    bits += value.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let index = 0; index + 8 <= bits.length; index += 8) {
    bytes.push(Number.parseInt(bits.slice(index, index + 8), 2));
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(
    BigInt(Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS))
  );
  const digest = createHmac("sha1", Buffer.from(bytes))
    .update(counter)
    .digest();
  const offset = (digest.at(-1) ?? 0) % 16;
  const binary = digest.readUInt32BE(offset) % 2 ** 31;
  return String(binary % 1_000_000).padStart(6, "0");
}

/** A fresh code: if the current one ends within 3 seconds, wait for the next. */
export async function freshTotp(secret: string): Promise<string> {
  const left =
    TOTP_STEP_SECONDS - (Math.floor(Date.now() / 1000) % TOTP_STEP_SECONDS);
  if (left <= 3) {
    await sleep((left + 1) * 1000);
  }
  return totpCode(secret);
}
