import { test as base, expect } from "@playwright/test";
import { processEnv } from "../../../../tests/kit/env";
import { createMailbox, mailboxUrl } from "../../../../tests/kit/mailbox";
import { chooseService } from "./service-choice";

// The booking journey that crosses the worker and the email (ADR-0081, #3069):
// a guest books on the page, the API queues the confirmation email, the worker
// sends it, and the mail catcher receives it. The test reads the email there,
// checks what it says, and opens the manage link from the email (not the one on
// the page) to see the same booking.
//
// Data and stack: as book-manage-cancel.spec.ts, plus the mail catcher and the
// API's worker (scripts/verification/e2e-api.sh runs both). The seeded services
// take no deposit, so the email is "We received your booking request".
//
// The booking is cancelled at the end so the seed's free times are not used up;
// that cancellation email is not asserted here.

const SLUG = "babydoll-beauty-bar";
const BUSINESS = "Babydoll Beauty Bar";
const CATEGORY = "Brows";
const SERVICE = "Signature brow sculpt & wax";
const RE_MANAGE_PATH = new RegExp(`/${SLUG}/booking/[\\w-]+$`, "u");
const RE_MANAGE_URL_IN_TEXT = new RegExp(
  `https?://[^\\s<>"]+/${SLUG}/booking/[\\w-]+`,
  "u"
);
const RECEIVED_SUBJECT = new RegExp(
  `^We received your booking request at ${BUSINESS}$`,
  "u"
);
// The worker drains the outbox at seconds 10 and 40, so the email can take 30 s.
const MAIL_TIMEOUT_MS = 70_000;

const test = base.extend<object, { mailbox: ReturnType<typeof createMailbox> }>(
  {
    mailbox: [
      async ({ playwright: _playwright }, use) => {
        await use(createMailbox(mailboxUrl(processEnv)));
      },
      { scope: "worker" },
    ],
  }
);

test("a guest books and the confirmation email carries a working manage link", async ({
  page,
  mailbox,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  // A hyphen, not "+tag": see book-manage-cancel.spec.ts (#1982).
  const email = `e2e-mail-${Date.now()}@example.com`;
  const first = "Mailed";
  const startedAt = Date.now();

  await page.goto(`/${SLUG}`);
  await expect(
    page.getByRole("heading", { level: 1, name: BUSINESS })
  ).toBeVisible();
  const form = page.getByRole("form", { name: "Book an appointment" });
  const times = form.getByRole("group", { exact: true, name: "Time" });

  // The radio is controlled by React: retry until the page has hydrated.
  await expect(async () => {
    if (!(await times.isVisible())) {
      await chooseService(form, CATEGORY, SERVICE);
    }
    await expect(times).toBeVisible({ timeout: 5000 });
  }).toPass();

  // The last day offered: the studio refuses cancelling inside 24 hours.
  const days = form.getByRole("group", { exact: true, name: "Day" });
  await days.getByRole("radio").last().check();
  await times.getByRole("radio").first().check();

  await form.getByLabel("Name", { exact: true }).fill(`${first} Tester`);
  await form.getByLabel("Email", { exact: true }).fill(email);
  await form.getByRole("button", { name: "Request my booking" }).click();

  const done = page.getByRole("region", { name: `Thank you, ${first}` });
  await expect(done).toBeVisible();
  await expect(done.getByText(SERVICE)).toBeVisible();

  // The output: the email the worker sent, read from the mail catcher.
  const mail = await mailbox.waitForMail({
    to: email,
    since: startedAt - 5000,
    subject: RECEIVED_SUBJECT,
    timeoutMs: MAIL_TIMEOUT_MS,
  });
  const body = await mailbox.text(mail.id);
  expect(body).toContain(SERVICE);
  const manageUrl = RE_MANAGE_URL_IN_TEXT.exec(body)?.[0];
  expect(manageUrl, "the email holds the manage link").toBeDefined();

  // The link from the email opens the booking the guest just made.
  await page.goto(manageUrl ?? "");
  await expect(page).toHaveURL(RE_MANAGE_PATH);
  await expect(
    page.getByRole("heading", { level: 1, name: "Your booking" })
  ).toBeVisible();
  const booking = page.getByRole("article");
  await expect(booking.getByRole("heading", { name: SERVICE })).toBeVisible();
  await expect(booking.getByText(`${first} Tester`)).toBeVisible();

  // Clean up: cancel, so the seeded time is free for the next run.
  const confirm = booking.getByRole("group", { name: "Confirm cancellation" });
  await expect(async () => {
    await booking.getByRole("button", { name: "Cancel booking" }).click();
    await expect(confirm).toBeVisible({ timeout: 2000 });
  }).toPass();
  await confirm.getByRole("button", { name: "Yes, cancel my booking" }).click();
  await expect(booking.getByText("Cancelled", { exact: true })).toBeVisible();

  expect(pageErrors).toEqual([]);
});
