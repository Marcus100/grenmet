"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { verifyStepUpAction } from "@/app/(console)/step-up-actions";
import {
  STEP_UP_CODE_PATTERN,
  STEP_UP_IDLE,
  type StepUpFormState,
  stepUpMessage,
} from "@/lib/step-up";

const FIELD =
  "rounded-md border bg-background px-2.5 py-1.5 font-mono tracking-widest";
const BUTTON = "rounded-md border px-3 py-1.5 text-sm hover:bg-muted";

interface StepUpFormProps {
  /**
   * The host's action state that asked for the step-up (a new object per
   * refusal). After a Cancel, a new `attempt` opens the form again.
   */
  readonly attempt?: unknown;
  /** Called on Cancel after the form hides, for a host that owns the dismissal. */
  readonly onCancel?: () => void;
}

/**
 * A six-digit authenticator code for a step-up. It verifies the code and stays on
 * the page. It never repeats the action that needed the step-up: the user submits
 * that form again once the result says "Verified for N minutes" (the window the
 * API granted). Focus moves to the code input when it opens. The status and
 * alert regions are always on the page and only filled after a result, so
 * screen readers announce it. Cancel hides the form.
 */
export function StepUpForm({ attempt, onCancel }: StepUpFormProps) {
  const [state, action, pending] = useActionState<StepUpFormState, FormData>(
    verifyStepUpAction,
    STEP_UP_IDLE
  );
  // The attempt that was cancelled, boxed so an `attempt` of undefined counts.
  const [dismissed, setDismissed] = useState<{ attempt: unknown } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const hintId = useId();
  const open = dismissed === null || dismissed.attempt !== attempt;

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  if (!open) return null;

  const message = stepUpMessage(state);
  const verified = state.outcome === "verified";

  function cancel() {
    setDismissed({ attempt });
    onCancel?.();
  }

  return (
    <section
      aria-labelledby={headingId}
      className="grid max-w-md gap-2 rounded-md border p-3 text-sm"
    >
      <h2 className="font-semibold" id={headingId}>
        Confirm with your authenticator
      </h2>
      <p className="text-muted-foreground" id={hintId}>
        This change needs a current code from your authenticator app. Enter the
        6-digit code. The action is not repeated for you.
      </p>
      <form action={action} className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          Authenticator code
          <input
            aria-describedby={hintId}
            autoComplete="one-time-code"
            className={FIELD}
            inputMode="numeric"
            minLength={6}
            name="code"
            pattern={STEP_UP_CODE_PATTERN}
            ref={input}
            required
            type="text"
          />
        </label>
        <button className={BUTTON} disabled={pending} type="submit">
          Verify code
        </button>
        <button className={BUTTON} onClick={cancel} type="button">
          Cancel
        </button>
      </form>
      <div>
        <p role="status">{verified ? message : null}</p>
        <p role="alert">
          {message && !verified ? `Problem: ${message}` : null}
        </p>
      </div>
    </section>
  );
}
