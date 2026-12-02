"use client";

import { useActionState } from "react";
import { verifyStepUpAction } from "@/app/(console)/step-up-actions";
import {
  STEP_UP_IDLE,
  STEP_UP_MESSAGES,
  type StepUpFormState,
} from "@/lib/step-up";

const FIELD =
  "rounded-md border bg-background px-2.5 py-1.5 font-mono tracking-widest";
const BUTTON = "rounded-md border px-3 py-1.5 text-sm hover:bg-muted";

/**
 * A six-digit authenticator code for a step-up. It verifies the code and stays on
 * the page. It never repeats the action that needed the step-up: the user submits
 * that form again once the result says "Verified for 10 minutes".
 */
export function StepUpForm() {
  const [state, action, pending] = useActionState<StepUpFormState, FormData>(
    verifyStepUpAction,
    STEP_UP_IDLE
  );
  const message =
    state.outcome === "idle" ? null : STEP_UP_MESSAGES[state.outcome];
  const verified = state.outcome === "verified";

  return (
    <section
      aria-labelledby="step-up-heading"
      className="grid max-w-md gap-2 rounded-md border p-3 text-sm"
    >
      <h2 className="font-semibold" id="step-up-heading">
        Confirm with your authenticator
      </h2>
      <p className="text-muted-foreground">
        This change needs a current code from your authenticator app. Enter the
        6-digit code. The action is not repeated for you.
      </p>
      <form action={action} className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          Authenticator code
          <input
            autoComplete="one-time-code"
            className={FIELD}
            inputMode="numeric"
            maxLength={6}
            minLength={6}
            name="code"
            pattern="[0-9]{6}"
            required
            type="text"
          />
        </label>
        <button className={BUTTON} disabled={pending} type="submit">
          Verify code
        </button>
      </form>
      {message ? (
        <p role={verified ? "status" : "alert"}>
          {verified ? "" : "Problem: "}
          {message}
        </p>
      ) : null}
    </section>
  );
}
