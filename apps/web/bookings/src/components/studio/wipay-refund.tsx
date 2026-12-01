"use client";

// A refund the business made in its WiPay dashboard, recorded here (#1671 item 9).
// WiPay has no refund API, so staff refund in the dashboard first and then record the
// same amount, reference and day. A repeat of the same reference is the same refund.
// Results are announced (role="status" saved, role="alert" refusal) and take focus.

import type { BookingStudioDetail } from "@barrelsgd/api-client";
import { Button } from "@barrelsgd/ui/components/ui/button";
import { Input } from "@barrelsgd/ui/components/ui/input";
import { Label } from "@barrelsgd/ui/components/ui/label";
import { useActionState, useEffect, useId, useRef } from "react";
import { recordWipayRefundAction } from "@/app/studio/[orgSlug]/bookings/[id]/actions";
import { CARD } from "@/components/studio/studio-ui";
import { keepValuesOnSubmit } from "@/lib/keep-values";
import { IDLE } from "@/lib/studio-action-state";

const TARGET = "min-h-11";

export interface WiPayRefundProps {
  bookingId: string;
  currency: string;
  intentId: string;
  orgSlug: string;
  /** Captured minus refunded, in minor units: the most this form can refund. */
  refundableMinor: number;
  /** The business's IANA timezone: the default day is the business's today. */
  timezone: string;
}

/** The business's calendar day as YYYY-MM-DD (the form's default and its maximum). */
function businessToday(timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone: timezone,
    year: "numeric",
  }).format(new Date());
}

export function WiPayRefund({
  bookingId,
  currency,
  intentId,
  orgSlug,
  refundableMinor,
  timezone,
}: WiPayRefundProps) {
  const [state, formAction, pending] = useActionState(
    recordWipayRefundAction.bind(null, orgSlug, bookingId, intentId),
    IDLE
  );
  const amountId = useId();
  const referenceId = useId();
  const dayId = useId();
  const reasonId = useId();
  const savedRef = useRef<HTMLParagraphElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const today = businessToday(timezone);

  useEffect(() => {
    if (state.status === "success") {
      savedRef.current?.focus();
    }
    if (state.status === "error") {
      errorRef.current?.focus();
    }
  }, [state]);

  return (
    <section
      aria-labelledby="wipay-refund-title"
      className={`${CARD} space-y-3`}
    >
      <h2 className="text-lg font-semibold" id="wipay-refund-title">
        Record a WiPay refund
      </h2>
      <p className="text-foreground/80">
        WiPay has no refund API. Refund the payment in the WiPay dashboard
        first, then record the same amount, reference and day here. Refund up to{" "}
        {currency} {(refundableMinor / 100).toFixed(2)}.
      </p>
      <form className="grid gap-4" onSubmit={keepValuesOnSubmit(formAction)}>
        <div className="space-y-1">
          <Label className="font-medium" htmlFor={amountId}>
            Amount refunded ({currency})
          </Label>
          <Input
            className="h-11"
            defaultValue={(refundableMinor / 100).toFixed(2)}
            id={amountId}
            inputMode="decimal"
            name="amount"
            required
          />
        </div>
        <div className="space-y-1">
          <Label className="font-medium" htmlFor={referenceId}>
            WiPay reference
          </Label>
          <Input
            autoComplete="off"
            className="h-11"
            id={referenceId}
            maxLength={64}
            name="wipayReference"
            required
          />
        </div>
        <div className="space-y-1">
          <Label className="font-medium" htmlFor={dayId}>
            Day the refund was made
          </Label>
          <Input
            className="h-11"
            defaultValue={today}
            id={dayId}
            max={today}
            name="refundedOn"
            required
            type="date"
          />
        </div>
        <div className="space-y-1">
          <Label className="font-medium" htmlFor={reasonId}>
            Reason
          </Label>
          <Input
            className="h-11"
            id={reasonId}
            maxLength={500}
            minLength={3}
            name="reason"
            required
          />
        </div>
        {state.status === "success" ? (
          <p
            className="border-border bg-muted rounded-lg border p-3 font-medium"
            ref={savedRef}
            role="status"
            tabIndex={-1}
          >
            {state.message}
          </p>
        ) : null}
        {state.status === "error" ? (
          <div
            className="border-destructive/40 bg-destructive/10 space-y-1 rounded-lg border p-3"
            ref={errorRef}
            role="alert"
            tabIndex={-1}
          >
            <p className="font-semibold">{state.message}</p>
            <p className="text-muted-foreground">{state.nextStep}</p>
          </div>
        ) : null}
        <div>
          <Button
            className={TARGET}
            disabled={pending}
            size="touch"
            type="submit"
          >
            {pending ? "Saving..." : "Record refund"}
          </Button>
        </div>
      </form>
    </section>
  );
}

/**
 * The refund form for a booking whose deposit was taken through WiPay and still has money
 * to refund, for staff who can manage bookings. Renders nothing otherwise.
 */
export function WiPayRefundForBooking({
  booking,
  canManage,
  orgSlug,
  timezone,
}: {
  booking: BookingStudioDetail;
  canManage: boolean;
  orgSlug: string;
  timezone: string;
}) {
  const intentId = booking.deposit_intent_id;
  const refundableMinor =
    booking.deposit_captured_minor - booking.deposit_refunded_minor;
  if (
    !(canManage && intentId) ||
    booking.deposit_provider !== "wipay" ||
    refundableMinor <= 0
  ) {
    return null;
  }
  return (
    <WiPayRefund
      bookingId={booking.id}
      currency={booking.currency}
      intentId={intentId}
      orgSlug={orgSlug}
      refundableMinor={refundableMinor}
      timezone={timezone}
    />
  );
}
