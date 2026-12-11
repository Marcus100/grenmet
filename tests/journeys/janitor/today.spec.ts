import { expect, test } from "@playwright/test";
import { createMailbox, mailboxUrl, processEnv } from "../../kit";

// The journey signs in on the page with the emailed code, so it does not use the
// kit's signed-in storage state. The mail catcher is the local one only.
const mailbox = createMailbox(mailboxUrl(processEnv));

// The seeded cleaner the journey signs in as. The seed it needs (a janitor
// person with this work email and a shift today) is not in the repository yet:
// see the PR description. E2E_JANITOR_EMAIL overrides it.
const CLEANER_EMAIL = processEnv.E2E_JANITOR_EMAIL ?? "cleaner@example.com";
const SHIFT_LABEL = /.+, .+/u;

test("a cleaner signs in with the emailed code and sees a shift on Today", {
  tag: ["@journey-janitor-today", "@smoke"],
}, async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Email" }).fill(CLEANER_EMAIL);
  const sentAt = Date.now();
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByText(`Code sent to ${CLEANER_EMAIL}.`)).toBeVisible();

  const code = await mailbox.waitForCode({
    to: CLEANER_EMAIL,
    since: sentAt,
  });
  await page.getByRole("textbox", { name: "Code from the email" }).fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByLabel("Janitor")).toBeVisible();
  await expect(page.getByText("Today", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByRole("region", { name: SHIFT_LABEL }).first()
  ).toBeVisible();
});
