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
   * refusal). Each new `attempt` opens a fresh form: no earlier result, focus
   * in the code input, and open again after a Cancel.
   */
  readonly attempt?: unknown;
  /** Called on Cancel after the form hides, for a host that owns the dismissal. */
  readonly onCancel?: () => void;
}

/**
 * Where focus goes after Cancel: the element that had it when the form opened
 * (the host's submit button), else the page heading. The form itself is gone.
 */
function restoreFocus(opener: Element | null) {
  if (
    opener instanceof HTMLElement &&
    opener.isConnected &&
    opener !== document.body
  ) {
    opener.focus();
    return;
  }
  const heading = document.querySelector<HTMLElement>("main h1, h1");
  if (!heading) return;
  if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
  heading.focus();
}

/** One attempt's form. Remounted per attempt, so its result starts empty. */
function StepUpCodeForm({ onDismiss }: { readonly onDismiss: () => void }) {
  const [state, action, pending] = useActionState<StepUpFormState, FormData>(
    verifyStepUpAction,
    STEP_UP_IDLE
  );
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);
  const headingId = useId();
  const hintId = useId();

  useEffect(() => {
    opener.current = document.activeElement;
    input.current?.focus();
  }, []);

  const message = stepUpMessage(state);
  const verified = state.outcome === "verified";

  function cancel() {
    onDismiss();
    restoreFocus(opener.current);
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

/**
 * A six-digit authenticator code for a step-up. It verifies the code and stays on
 * the page. It never repeats the action that needed the step-up: the user submits
 * that form again once the result says "Verified for N minutes" (the window the
 * API granted). Focus moves to the code input when it opens and on every new
 * refusal. The status and alert regions are always on the page and only filled
 * after a result, so screen readers announce it. Cancel hides the form and
 * returns focus to where it was.
 */
export function StepUpForm({ attempt, onCancel }: StepUpFormProps) {
  // A new attempt remounts the code form (`key`) and undoes a Cancel.
  const [current, setCurrent] = useState({
    attempt,
    dismissed: false,
    generation: 0,
  });
  if (current.attempt !== attempt) {
    setCurrent({
      attempt,
      dismissed: false,
      generation: current.generation + 1,
    });
  }
  if (current.dismissed) return null;

  function dismiss() {
    setCurrent((previous) => ({ ...previous, dismissed: true }));
    onCancel?.();
  }

  return <StepUpCodeForm key={current.generation} onDismiss={dismiss} />;
}
