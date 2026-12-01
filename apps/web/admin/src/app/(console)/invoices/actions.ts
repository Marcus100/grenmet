"use server";

import { isAuthApiError } from "@barrelsgd/auth";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  createCustomer,
  createInvoiceDraft,
  deleteInvoiceDraft,
  issueInvoice,
  recordPayment,
  replaceInvoiceDraft,
  voidInvoice,
} from "@/lib/billing-api";
import {
  type NoticeCode,
  noticeForStatus,
  PAYMENT_BODY_PARAM,
  PAYMENT_KEY_PARAM,
  type PaymentBody,
  parseCarriedPayment,
  parseCustomer,
  parseDraft,
  parseInvoiceId,
  parseIssueDate,
  parsePayment,
  parsePaymentKey,
  parseVoidReason,
} from "@/lib/invoice-form";
import { reportError } from "@/lib/report-error";
import { requireGate } from "@/lib/staff-gate";

// Server actions only validate and proxy to FastAPI, which re-checks the
// caller and owns totals, tax, numbering and every state rule.

async function staffToken(returnTo: string): Promise<string> {
  const gate = await requireGate(returnTo);
  if (gate.status !== "staff") redirect("/");
  return gate.accessToken;
}

function invoicePath(id: string): `/invoices/${string}` {
  return `/invoices/${encodeURIComponent(id)}`;
}

function failureNotice(error: unknown): NoticeCode {
  if (!isAuthApiError(error)) throw error;
  if (error.status === 401) redirect("/signin?sign_in=expired");
  return noticeForStatus(error.status, error.detail);
}

async function perform(
  id: string,
  success: NoticeCode,
  run: () => Promise<unknown>
): Promise<never> {
  let notice: NoticeCode = success;
  try {
    await run();
  } catch (error) {
    notice = failureNotice(error);
  }
  revalidateInvoice(id);
  redirect(`${invoicePath(id)}?notice=${notice}`);
}

function revalidateInvoice(id: string): void {
  revalidatePath(invoicePath(id));
  revalidatePath("/invoices");
  revalidatePath("/receivables");
}

function target(formData: FormData): string {
  const id = parseInvoiceId(formData);
  if (!id) redirect("/invoices");
  return id;
}

export async function createDraftAction(formData: FormData): Promise<never> {
  const token = await staffToken("/invoices/new");
  const parsed = parseDraft(formData);
  if (!parsed.ok) redirect("/invoices/new?notice=invalid");
  let id: string;
  try {
    id = (await createInvoiceDraft(token, parsed.value)).id;
  } catch (error) {
    redirect(`/invoices/new?notice=${failureNotice(error)}`);
  }
  revalidatePath("/invoices");
  redirect(`${invoicePath(id)}?notice=created`);
}

export async function saveDraftAction(formData: FormData): Promise<never> {
  const id = target(formData);
  const token = await staffToken(invoicePath(id));
  const parsed = parseDraft(formData);
  if (!parsed.ok) redirect(`${invoicePath(id)}?notice=invalid`);
  return await perform(id, "saved", () =>
    replaceInvoiceDraft(token, id, parsed.value)
  );
}

export async function deleteDraftAction(formData: FormData): Promise<never> {
  const id = target(formData);
  const token = await staffToken(invoicePath(id));
  try {
    await deleteInvoiceDraft(token, id);
  } catch (error) {
    redirect(`${invoicePath(id)}?notice=${failureNotice(error)}`);
  }
  revalidatePath("/invoices");
  redirect("/invoices");
}

export async function issueAction(formData: FormData): Promise<never> {
  const id = target(formData);
  const token = await staffToken(invoicePath(id));
  const date = parseIssueDate(formData);
  if (!date.ok) redirect(`${invoicePath(id)}?notice=invalid`);
  return await perform(id, "issued", () => issueInvoice(token, id, date.value));
}

export async function voidAction(formData: FormData): Promise<never> {
  const id = target(formData);
  const token = await staffToken(invoicePath(id));
  const reason = parseVoidReason(formData);
  if (!reason.ok) redirect(`${invoicePath(id)}?notice=invalid`);
  return await perform(id, "voided", () =>
    voidInvoice(token, id, reason.value)
  );
}

export async function recordPaymentAction(formData: FormData): Promise<never> {
  const id = target(formData);
  const token = await staffToken(invoicePath(id));
  // One key per payment attempt. Any outcome other than a confirmed success carries
  // the key back, with the body it was sent with, so the retry replays it. The key
  // is read before the body is validated: an invalid retry must not drop a key that
  // may already have been used (#2207).
  const key = parsePaymentKey(formData.get("idempotency_key"));
  if (!key) redirect(`${invoicePath(id)}?notice=invalid`);
  const carried = parseCarriedPayment(formData.get("carried_body"));
  const payment = parsePayment(formData);
  if (!payment.ok) {
    redirect(`${invoicePath(id)}?notice=invalid${carry(key, carried)}`);
  }
  let notice: NoticeCode = "paid";
  try {
    await recordPayment(token, id, key, payment.value);
  } catch (error) {
    if (isAuthApiError(error)) {
      notice = failureNotice(error);
    } else {
      // No answer at all (a timeout or a dropped connection): the payment may
      // have been recorded, so keep the key.
      reportError(error, "admin-invoices");
      notice = "failed";
    }
  }
  revalidateInvoice(id);
  const note = notice === "paid" ? "" : carry(key, payment.value);
  redirect(`${invoicePath(id)}?notice=${notice}${note}`);
}

/** The payment key, and the body it was sent with, for the next render of the form. */
function carry(key: string, body: PaymentBody | undefined): string {
  const params = new URLSearchParams({ [PAYMENT_KEY_PARAM]: key });
  if (body) params.set(PAYMENT_BODY_PARAM, JSON.stringify(body));
  return `&${params.toString()}`;
}

export async function createCustomerAction(formData: FormData): Promise<never> {
  const token = await staffToken("/customers");
  const parsed = parseCustomer(formData);
  if (!parsed.ok) redirect("/customers?notice=invalid");
  try {
    await createCustomer(token, parsed.value);
  } catch (error) {
    redirect(`/customers?notice=${failureNotice(error)}`);
  }
  revalidatePath("/customers");
  redirect("/customers?notice=customer");
}
