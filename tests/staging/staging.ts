import { test as base, expect, type Page } from "@playwright/test";

/**
 * Shared fixtures for the staging journeys. playwright.config.ts reads the
 * environment once and passes it in as options, so specs never read it and no
 * helper prints a credential. Hosts are always on the staging domain.
 */
export interface StagingOptions {
  /** The signed-in journeys' test account; undefined skips them. */
  account: { email: string; password: string } | undefined;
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
 * a browser "fill out this field" tooltip.
 */
export async function signInWithPassword(
  page: Page,
  account: { email: string; password: string }
): Promise<void> {
  await openPasswordSignIn(page);
  const email = page.getByLabel(EMAIL).first();
  await email.fill(account.email);
  await expect(email).toHaveValue(account.email);
  await page.getByLabel(PASSWORD).first().fill(account.password);
  // Retries, so a late reset of the form is caught before submitting.
  await expect(email).toHaveValue(account.email);
  await page.getByRole("button", { name: SIGN_IN }).click();
}
