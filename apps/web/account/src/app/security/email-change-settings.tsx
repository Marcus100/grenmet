"use client";

import {
  type FormEvent,
  startTransition,
  useActionState,
  useRef,
  useState,
} from "react";
import { ConfirmItsYou } from "@/components/confirm-its-you";
import {
  errorBoxClass,
  inputClass,
  labelClass,
  primaryButtonClass,
} from "@/components/form-styles";
import { SettingsRow } from "@/components/settings-rows";
import { initialEmailChangeState } from "@/lib/security-types";
import { useHydrated } from "@/lib/use-hydrated";
import { changeEmailAction } from "./actions";

// 44px tap target on phones; desktop keeps the compact button.
const outlineButton =
  "min-h-11 rounded-lg border border-border px-3 py-1.5 font-medium text-foreground text-sm transition hover:bg-muted disabled:opacity-50 md:min-h-0";

interface EmailChangeSettingsProps {
  /** The address the person signs in with now. It is emailed a notice once it changes. */
  readonly currentEmail: string;
  /** What "Confirm it's you" asks: a password, or for none a code emailed to the account. */
  readonly hasPassword: boolean;
  /** Two-step is on: "Confirm it's you" also asks for the app's code. */
  readonly twoStep: boolean;
}

/**
 * Change the sign-in email (#3083). The person types only the new address. When the
 * API wants proof it shows "Confirm it's you" on this page (no sign-out, nothing
 * retyped) and sends the same address again. On success this device stays signed in,
 * every other one ends, and the page says to verify the new address. The action redirects, so this component has no success state.
 */
export function EmailChangeSettings({
  currentEmail,
  hasPassword,
  twoStep,
}: EmailChangeSettingsProps) {
  const [open, setOpen] = useState(false);
  const [changeState, changeAction, changing] = useActionState(
    changeEmailAction,
    initialEmailChangeState
  );
  // The refusal this person already confirmed: a later one asks again.
  const [confirmedFor, setConfirmedFor] = useState<unknown>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const hydrated = useHydrated();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => {
      changeAction(data);
    });
  }

  const asking = Boolean(changeState.confirm) && confirmedFor !== changeState;

  return (
    <SettingsRow
      action={
        <button
          aria-expanded={open}
          className={outlineButton}
          onClick={() => setOpen((shown) => !shown)}
          type="button"
        >
          {open ? "Close" : "Change email"}
        </button>
      }
      description={`You sign in with ${currentEmail}.`}
      title="Address you sign in with"
    >
      {open ? (
        <div className="space-y-5">
          {asking ? (
            <ConfirmItsYou
              hasPassword={hasPassword}
              message={changeState.confirm ?? ""}
              onConfirmed={() => {
                // Go on with the address already typed: nothing is retyped.
                setConfirmedFor(changeState);
                startTransition(() => formRef.current?.requestSubmit());
              }}
              twoStep={twoStep}
            />
          ) : null}
          <form className="space-y-5" onSubmit={submit} ref={formRef}>
            <p className="text-muted-foreground text-sm">
              We will email {currentEmail} to tell it the address has changed.
              Your other devices will be signed out; you stay signed in here.
              Afterwards you confirm the new address with a code.
            </p>

            {changeState.error ? (
              <div className={errorBoxClass} role="alert">
                {changeState.error}
              </div>
            ) : null}

            <div className="space-y-2">
              <label className={labelClass} htmlFor="new-email">
                New email address
              </label>
              <input
                autoComplete="email"
                autoFocus
                className={inputClass}
                id="new-email"
                maxLength={254}
                name="email"
                required
                type="email"
              />
            </div>

            <button
              className={primaryButtonClass}
              disabled={!hydrated || changing}
              type="submit"
            >
              {changing ? "Changing…" : "Change email"}
            </button>
          </form>
        </div>
      ) : null}
    </SettingsRow>
  );
}
