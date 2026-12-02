import { expect, type Page, test } from "@playwright/test";

// Requires: pnpm start (Docker/FastAPI) + pnpm dev:web:auth running.
// The account is the first superuser the API seeds in a local environment
// (scripts/initial_data.py: FIRST_SUPERUSER / FIRST_SUPERUSER_PASSWORD), with
// the placeholder values local development and CI both use.
const EMAIL = "admin@example.com";
const PASSWORD = "changethis";

const RE_WRONG_CREDENTIALS = /incorrect email or password/iu;
const RE_PASSWORD_MODE = /method=password/u;

// The sign-in page leads with an emailed code; these cases use the password form.
const PASSWORD_SIGN_IN = "/?method=password";
const ACCOUNT_HOME = "http://account.e2e.test/";

// By role: the "Show password" button carries the word "password" as well.
const password = (page: Page) =>
  page.getByRole("textbox", { name: "Password" });

test.describe("Sign-in page", () => {
  test("code-first — the emailed code is offered before the password", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Sign in or create an account" })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue" })).toBeVisible();
    await expect(password(page)).toHaveCount(0);
    await page.getByText("More ways to sign in").click();
    await page.getByRole("link", { name: "Sign in with a password" }).click();
    await expect(password(page)).toBeVisible();
  });

  test("happy path — signs in and lands on the account home", async ({
    page,
  }) => {
    // The account app is another host; answer it with a stub page.
    await page.route("http://account.e2e.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<h1>Account home</h1>",
      })
    );
    await page.goto(PASSWORD_SIGN_IN);
    await page.getByLabel("Email address").fill(EMAIL);
    await password(page).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    // A session now exists: auth sends the signed-in person to the account app.
    await expect(page).toHaveURL(ACCOUNT_HOME);
    await expect(
      page.getByRole("heading", { level: 1, name: "Account home" })
    ).toBeVisible();
  });

  test("wrong password — shows error, stays on sign-in", async ({ page }) => {
    await page.goto(PASSWORD_SIGN_IN);
    await page.getByLabel("Email address").fill(EMAIL);
    await password(page).fill("wrong-password");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByText(RE_WRONG_CREDENTIALS)).toBeVisible();
    await expect(page).toHaveURL(RE_PASSWORD_MODE);
  });

  test("returnTo — redirects to the requested path after sign-in", async ({
    page,
  }) => {
    // A plain allowed return host (AUTH_ALLOWED_RETURN_HOSTS in
    // playwright.config.ts), stubbed here. auth's own signed-in pages moved to
    // the account app, so the hop is always to another host.
    await page.route("https://return.e2e.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<h1>Back where you started</h1>",
      })
    );
    await page.goto(
      "/?method=password&returnTo=https%3A%2F%2Freturn.e2e.test%2Fdone"
    );
    await page.getByLabel("Email address").fill(EMAIL);
    await password(page).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    // The exact address: the sign-in address carries the target as a
    // parameter too, so a pattern match would pass without any redirect.
    await expect(page).toHaveURL("https://return.e2e.test/done");
    await expect(
      page.getByRole("heading", { level: 1, name: "Back where you started" })
    ).toBeVisible();
  });
});
