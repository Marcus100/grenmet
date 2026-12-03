"use client";

import type { BookingClaimable } from "@barrelsgd/api-client";
import { Button } from "@barrelsgd/ui/components/ui/button";
import { useActionState, useSyncExternalStore } from "react";
import { errorBoxClass, noticeBoxClass } from "@/components/form-styles";
import { clockRange } from "@/lib/booking-days";
import { bookingStatusLabel } from "@/lib/booking-status";
import {
  ALL_FIELD,
  BOOKING_FIELD,
  CLAIM_IDLE,
  INTENT_ALL,
  INTENT_FIELD,
  outcomeWords,
} from "@/lib/claim-bookings";
import { claimBookingsAction } from "./actions";

const subscribe = () => () => undefined;
const BEFORE_LOAD = "";
const viewerZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

interface ClaimFormProps {
  readonly bookings: readonly BookingClaimable[];
  /** Where an unverified person goes to confirm their email address. */
  readonly verifyEmailUrl: string;
}

/**
 * Every claimable booking, ticked by default: "Claim selected" sends the ticked
 * rows, "Claim all" sends every row. The answer is shown per booking in plain
 * words; a refusal is always the same sentence, with no reason.
 */
export function ClaimForm({ bookings, verifyEmailUrl }: ClaimFormProps) {
  const [state, formAction, pending] = useActionState(
    claimBookingsAction,
    CLAIM_IDLE
  );
  const loaded = useSyncExternalStore(subscribe, viewerZone, () => BEFORE_LOAD);
  const outcomes = new Map(
    state.status === "done"
      ? state.results.map((row) => [row.bookingId, row.outcome] as const)
      : []
  );

  return (
    <form action={formAction} className="space-y-4">
      {state.status === "error" ? (
        <div className={errorBoxClass} role="alert">
          <p>{state.message}</p>
          {state.kind === "unverified" ? (
            <a className="font-medium underline" href={verifyEmailUrl}>
              Verify your email address
            </a>
          ) : null}
        </div>
      ) : null}
      {state.status === "done" ? (
        <div className={noticeBoxClass} role="status">
          {state.results.some((row) => row.outcome === "claimed")
            ? "Done. Your claimed bookings now appear in My bookings."
            : "Nothing was added to My bookings."}
        </div>
      ) : null}
      {bookings.map((booking) => (
        <input
          key={booking.id}
          name={ALL_FIELD}
          type="hidden"
          value={booking.id}
        />
      ))}
      <ul className="divide-y rounded-md border">
        {bookings.map((booking) => {
          const outcome = outcomes.get(booking.id);
          const inputId = `claim-${booking.id}`;
          return (
            <li className="flex min-w-0 items-start gap-3 p-4" key={booking.id}>
              <input
                className="accent-primary mt-1 size-5 shrink-0"
                defaultChecked
                id={inputId}
                name={BOOKING_FIELD}
                type="checkbox"
                value={booking.id}
              />
              <label className="min-w-0 space-y-1" htmlFor={inputId}>
                <span className="block font-semibold break-words">
                  {booking.service_name}
                </span>
                <span className="text-muted-foreground block text-sm break-words">
                  with {booking.business_name}
                </span>
                <span className="block text-sm">
                  <time dateTime={booking.starts_at}>
                    {clockRange(
                      booking.starts_at,
                      booking.ends_at,
                      loaded || "UTC",
                      loaded === BEFORE_LOAD
                    )}
                  </time>
                </span>
                <span className="block text-sm">
                  {bookingStatusLabel(booking.status)}
                </span>
                {outcome ? (
                  <span className="block text-sm font-medium" role="status">
                    {outcomeWords(outcome)}
                  </span>
                ) : null}
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button
          className="min-h-11 px-5"
          disabled={pending}
          type="submit"
          variant="default"
        >
          {pending ? "Claiming…" : "Claim selected"}
        </Button>
        <Button
          className="min-h-11 px-5"
          disabled={pending}
          name={INTENT_FIELD}
          type="submit"
          value={INTENT_ALL}
          variant="outline"
        >
          Claim all
        </Button>
      </div>
    </form>
  );
}
