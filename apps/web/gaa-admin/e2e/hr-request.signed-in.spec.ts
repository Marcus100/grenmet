import { expect, test } from "@playwright/test";
import { storageStatePath } from "../../../../tests/kit";
import { APPROVER_INDEX, REQUESTER_INDEX } from "./hr-accounts";

// The requester and the approver are two seeded accounts (hr-accounts.ts) signed
// in by hr.setup.ts. The leave request itself is made through the pages: the
// employee submits, the approver approves, the employee sees the outcome. The
// approved request also emails HR; that part waits for the mail catcher (#3150).

const TODAY_BUTTON = /^Today,/u;
const LEAVE_REQUEST_ROW = /Leave request.*Rhea Requester/u;
const APPROVED_ROW = /Approved/u;

test("an employee's leave request is approved and the employee sees it", {
  tag: "@journey-hr-request-approval",
}, async ({ browser }) => {
  const requester = await browser.newContext({
    storageState: storageStatePath(REQUESTER_INDEX),
  });
  const approver = await browser.newContext({
    storageState: storageStatePath(APPROVER_INDEX),
  });

  try {
    // The employee fills in the leave form and signs and submits it. The start
    // date is prefilled with today; the end date is today as well.
    const employee = await requester.newPage();
    await employee.goto("/hr/leave");
    await expect(
      employee.getByRole("heading", {
        name: "Application for Leave of Absence",
      })
    ).toBeVisible();
    await employee.getByLabel("End Date").click();
    await employee.getByRole("button", { name: TODAY_BUTTON }).click();
    await employee.getByLabel("Days Requested").fill("1");
    const submit = employee.getByRole("button", { name: "Sign & submit" });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(
      employee.getByText("Submitted copy — Reset to start a new form")
    ).toBeVisible();

    // The approver finds the request in the approvals inbox and approves it.
    const manager = await approver.newPage();
    await manager.goto("/hr/approvals");
    const row = manager.getByRole("row", { name: LEAVE_REQUEST_ROW }).first();
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Approve" }).click();
    await expect(manager.getByText("Approved", { exact: true })).toBeVisible();

    // The employee's own list now shows the outcome.
    await employee.goto("/hr/leave");
    await expect(
      employee.getByRole("row", { name: APPROVED_ROW }).first()
    ).toBeVisible();
  } finally {
    await requester.close();
    await approver.close();
  }
});
