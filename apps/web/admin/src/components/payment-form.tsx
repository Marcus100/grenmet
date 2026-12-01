"use client";

import { useActionState, useEffect, useRef, useState } from "react";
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
 * URL. A confirmed success redirects with a new `p`, which remounts the form with a
 * new key. "Start a new payment" discards the key on purpose.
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
  const [session, setSession] = useState({ id: 0, key: idempotencyKey });
  return (
    <PaymentSession
      currency={currency}
      initialKey={session.key}
      invoiceId={invoiceId}
      key={session.id}
      onStartNew={() =>
        setSession((current) => ({
          id: current.id + 1,
          key: crypto.randomUUID(),
        }))
      }
      outstandingMinor={outstandingMinor}
      today={today}
    />
  );
}

function PaymentSession({
  currency,
  initialKey,
  invoiceId,
  onStartNew,
  outstandingMinor,
  today,
}: {
  currency: string;
  initialKey: string;
  invoiceId: string;
  onStartNew: () => void;
  outstandingMinor: number;
  today: string;
}) {
  const [state, action, pending] = useActionState<PaymentFormState, FormData>(
    recordPaymentAction,
    initialPaymentState(initialKey, outstandingMinor, today)
  );
  const alertRef = useRef<HTMLParagraphElement>(null);
  const notice = noticeFor(state.notice);

  // Focus the outcome after each submit so a screen reader and keyboard users land on it.
  useEffect(() => {
    if (state.attempt > 0) alertRef.current?.focus();
  }, [state.attempt]);

  return (
    <div className="grid max-w-md gap-3">
      <form action={action} className="grid gap-3">
        <input name="invoice_id" type="hidden" value={invoiceId} />
        <input name="idempotency_key" type="hidden" value={state.key} />
        <label className="grid gap-1 text-sm">
          Method
          <select
            className={FIELD}
            defaultValue={state.values.method}
            name="method"
          >
            <option value="bank_transfer">Bank transfer</option>
            <option value="cash">Cash</option>
            <option value="cheque">Cheque</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Amount ({currency})
          <input
            className={FIELD}
            defaultValue={state.values.amount}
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
            defaultValue={state.values.paid_date}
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
            defaultValue={state.values.reference}
            maxLength={200}
            name="reference"
            type="text"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <button className={BUTTON} disabled={pending} type="submit">
            Record payment
          </button>
          {notice ? (
            <button className={BUTTON} onClick={onStartNew} type="button">
              Start a new payment
            </button>
          ) : null}
        </div>
      </form>
      {/* Outside the form and always mounted, so the outcome is announced in place. */}
      <p
        aria-live="assertive"
        className="text-sm"
        ref={alertRef}
        role="alert"
        tabIndex={-1}
      >
        {notice?.text ?? ""}
      </p>
    </div>
  );
}
