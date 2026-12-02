"use client";

import { Button } from "@barrelsgd/ui/components/ui/button";
import { useActionState, useId, useState } from "react";
import {
  errorBoxClass,
  inputClass,
  labelClass,
  noticeBoxClass,
} from "@/components/form-styles";
import {
  CONFIRM_FIELD,
  DELETE_CONFIRMATION,
  DELETE_IDLE,
  ERASE_FIELD,
  isDeleteConfirmed,
} from "@/lib/delete-account";
import { useHydrated } from "@/lib/use-hydrated";
import { deleteMyAccountAction } from "./actions";

/**
 * Shown when the sign-in is more than 10 minutes old. The button posts to
 * `/auth/reauth`, which ends every session and starts a fresh sign-in that
 * comes back here.
 */
function SignInAgain({ message }: { readonly message: string }) {
  return (
    <div className={`${noticeBoxClass} space-y-3`} role="alert">
      <p>{message}</p>
      <p className="text-muted-foreground">
        This signs you out on every device first, then brings you back here.
      </p>
      <form action="/auth/reauth" method="post">
        <Button className="min-h-11 px-5" type="submit" variant="outline">
          Sign in again
        </Button>
      </form>
    </div>
  );
}

/**
 * The typed confirmation, the opt-in erase of business contact records, and
 * the one destructive button. Success redirects to `/account-deleted`.
 */
export function DeleteAccountForm() {
  const [state, formAction, pending] = useActionState(
    deleteMyAccountAction,
    DELETE_IDLE
  );
  const [typed, setTyped] = useState("");
  const hydrated = useHydrated();
  const confirmId = useId();
  const eraseId = useId();
  const hintId = useId();
  const confirmed = isDeleteConfirmed(typed);

  return (
    <div className="max-w-md space-y-5">
      {state.status === "reauth" ? (
        <SignInAgain message={state.message} />
      ) : null}
      <form action={formAction} className="space-y-5">
        {state.status === "error" ? (
          <div className={errorBoxClass} role="alert">
            {state.message}
          </div>
        ) : null}
        <div className="flex items-start gap-3">
          <input
            className="accent-primary mt-1 size-5 shrink-0"
            id={eraseId}
            name={ERASE_FIELD}
            type="checkbox"
          />
          <label className="text-foreground text-sm" htmlFor={eraseId}>
            Also erase my details from the contact list of every business I
            booked or bought from on Barrels.
          </label>
        </div>
        <div className="space-y-2">
          <label className={labelClass} htmlFor={confirmId}>
            Type {DELETE_CONFIRMATION} to confirm
          </label>
          <input
            aria-describedby={hintId}
            autoCapitalize="characters"
            autoComplete="off"
            className={inputClass}
            id={confirmId}
            name={CONFIRM_FIELD}
            onChange={(event) => setTyped(event.target.value)}
            spellCheck={false}
            value={typed}
          />
          <p className="text-muted-foreground text-sm" id={hintId}>
            This cannot be undone.
          </p>
        </div>
        <Button
          className="min-h-11 w-full px-5 sm:w-auto"
          disabled={!confirmed || pending || !hydrated}
          type="submit"
          variant="destructive"
        >
          {pending ? "Deleting…" : "Delete my account"}
        </Button>
      </form>
    </div>
  );
}
