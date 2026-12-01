"use client";

import { useActionState } from "react";
import { recordPaymentAction } from "@/app/(console)/invoices/actions";
import {
  initialPaymentState,
  noticeFor,
  type PaymentFormState,
} from "@/lib/invoice-form";

const FIELD = "rounded-md border bg-background px-2.5 py-1.5";
const BUTTON = "rounded-md border px-3 py-1.5 text-sm hover:bg-muted";

/**
 * The manual payment form. The key and the values a failed submit was sent with live
 * in action state, so a retry reuses both and nothing about the payment is put in a
 * URL. A confirmed success redirects, and the next page gets a new key.
 */
export function PaymentForm({
  currency,
  idempotencyKey,
  invoiceId,
  outstandingMinor,
  today,
}: {
  currency: string;
  idempotencyKey: string;
  invoiceId: string;
  outstandingMinor: number;
  today: string;
}) {
  const [state, action] = useActionState<PaymentFormState, FormData>(
    recordPaymentAction,
    initialPaymentState(idempotencyKey, outstandingMinor, today)
  );
  const { values } = state;
  const notice = noticeFor(state.notice);
  return (
    <form action={action} className="grid max-w-md gap-3" key={state.attempt}>
      <input name="invoice_id" type="hidden" value={invoiceId} />
      <input name="idempotency_key" type="hidden" value={state.key} />
      <label className="grid gap-1 text-sm">
        Method
        <select className={FIELD} defaultValue={values.method} name="method">
          <option value="bank_transfer">Bank transfer</option>
          <option value="cash">Cash</option>
          <option value="cheque">Cheque</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Amount ({currency})
        <input
          className={FIELD}
          defaultValue={values.amount}
          inputMode="decimal"
          name="amount"
          required
          type="text"
        />
      </label>
      <label className="grid gap-1 text-sm">
        Date received
        <input
          className={FIELD}
          defaultValue={values.paid_date}
          max={today}
          name="paid_date"
          required
          type="date"
        />
      </label>
      <label className="grid gap-1 text-sm">
        Reference (optional)
        <input
          className={FIELD}
          defaultValue={values.reference}
          maxLength={200}
          name="reference"
          type="text"
        />
      </label>
      {notice ? (
        <p className="text-sm" role="alert">
          {notice.text}
        </p>
      ) : null}
      <div>
        <button className={BUTTON} type="submit">
          Record payment
        </button>
      </div>
    </form>
  );
}
