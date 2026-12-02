"use client";

import { Button } from "@barrelsgd/ui/components/ui/button";
import { useId, useState } from "react";
import {
  errorBoxClass,
  inputClass,
  labelClass,
} from "@/components/form-styles";
import {
  DELETE_CONFIRMATION,
  DELETE_IDLE,
  type DeleteAccountState,
  isDeleteConfirmed,
} from "@/lib/delete-account";
import { reportError } from "@/lib/report-error";
import { useHydrated } from "@/lib/use-hydrated";
import { deleteMyAccountAction } from "./actions";

/**
 * The typed confirmation, the opt-in erase of business contact records, and
 * the one destructive button. After the deletion the page says so; the person
 * is already signed out.
 */
export function DeleteAccountForm({
  homeHref,
}: {
  /** Where "Go to Barrels" leads once the account is gone. */
  readonly homeHref: string;
}) {
  const [typed, setTyped] = useState("");
  const [erase, setErase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<DeleteAccountState>(DELETE_IDLE);
  const hydrated = useHydrated();
  const confirmId = useId();
  const eraseId = useId();
  const hintId = useId();

  if (state.status === "deleted") {
    return (
      <div
        className="border-border bg-muted space-y-2 rounded-lg border px-5 py-4 text-sm leading-6"
        role="status"
      >
        <p className="text-foreground font-medium">Your account is deleted</p>
        <p className="text-muted-foreground">
          You have been signed out on every device. A last email to your old
          address confirms it.
        </p>
        <a
          className="text-foreground inline-flex min-h-11 items-center font-medium underline-offset-4 hover:underline"
          href={homeHref}
        >
          Go to Barrels
        </a>
      </div>
    );
  }

  const confirmed = isDeleteConfirmed(typed);
  return (
    <form
      className="max-w-md space-y-5"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!confirmed) return;
        setBusy(true);
        try {
          setState(
            await deleteMyAccountAction({
              confirmation: typed,
              eraseBusinessContacts: erase,
            })
          );
        } catch (error) {
          reportError(error, "account-delete");
          setState({
            status: "error",
            message:
              "Your account could not be deleted. Try again in a moment.",
          });
        } finally {
          setBusy(false);
        }
      }}
    >
      {state.status === "error" ? (
        <div className={errorBoxClass} role="alert">
          {state.message}
        </div>
      ) : null}
      <div className="flex items-start gap-3">
        <input
          checked={erase}
          className="accent-primary mt-1 size-5 shrink-0"
          id={eraseId}
          onChange={(event) => setErase(event.target.checked)}
          type="checkbox"
        />
        <label className="text-foreground text-sm" htmlFor={eraseId}>
          Also erase my details from the contact list of every business I booked
          or bought from on Barrels.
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
        disabled={!confirmed || busy || !hydrated}
        type="submit"
        variant="destructive"
      >
        {busy ? "Deleting…" : "Delete my account"}
      </Button>
    </form>
  );
}
