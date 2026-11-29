"use client";

// "Block this time" on the agenda: a dialog that adds one `time_off` for one
// provider. It submits the same action as Settings > Hours (saveTimeOffAction),
// so the business-clock rules and the API's field errors are the same. Success
// refreshes the agenda, so the block appears in place. A refusal keeps what was
// typed and names the field at fault.

import { Button } from "@barrelsgd/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@barrelsgd/ui/components/ui/dialog";
import { Input } from "@barrelsgd/ui/components/ui/input";
import { Label } from "@barrelsgd/ui/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@barrelsgd/ui/components/ui/native-select";
import { useRouter } from "next/navigation";
import { useActionState, useCallback, useEffect, useId, useState } from "react";
import { saveTimeOffAction } from "@/app/studio/[orgSlug]/settings/actions";
import {
  INPUT,
  SettingsResult,
} from "@/components/studio/settings/settings-ui";
import { keepValuesOnSubmit } from "@/lib/keep-values";
import { type ActionState, IDLE } from "@/lib/studio-action-state";
import type { TimeOffFieldErrors, TimeOffState } from "@/lib/time-off";

// The design spec's minimum touch target.
const TARGET = "min-h-11";
/** Matches the API's limit on a reason (`BookingExceptionCreate`). */
const REASON_MAX_CHARS = 200;
/** The default block when the agenda opens on a day: nine to ten on the business clock. */
const DEFAULT_START = "09:00";
const DEFAULT_END = "10:00";

export interface BlockTimeProvider {
  id: string;
  name: string;
}

export interface BlockTimeButtonProps {
  /** The day the block starts on, "YYYY-MM-DD" on the business clock. */
  day: string;
  /** The provider selected first (the agenda's filter), when one is set. */
  defaultProviderId: string;
  orgSlug: string;
  /** Active providers only: a retired person cannot take a new block. */
  providers: BlockTimeProvider[];
  zone: string;
}

export function BlockTimeButton({
  day,
  defaultProviderId,
  orgSlug,
  providers,
  zone,
}: BlockTimeButtonProps) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<ActionState>(IDLE);
  const router = useRouter();

  const saved = useCallback(() => {
    setOpen(false);
    setNotice({ status: "success", message: "Time blocked. It shows below." });
    router.refresh();
  }, [router]);

  return (
    <div className="space-y-2">
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogTrigger
          render={<Button className={TARGET} size="touch" variant="outline" />}
        >
          Block this time
        </DialogTrigger>
        <DialogContent>
          <BlockTimeForm
            day={day}
            defaultProviderId={defaultProviderId}
            onSaved={saved}
            orgSlug={orgSlug}
            providers={providers}
            zone={zone}
          />
        </DialogContent>
      </Dialog>
      <SettingsResult pending={false} state={notice} />
    </div>
  );
}

/** The form inside the dialog. Closing the dialog unmounts it, so each opening starts clean. */
function BlockTimeForm({
  day,
  defaultProviderId,
  onSaved,
  orgSlug,
  providers,
  zone,
}: {
  day: string;
  defaultProviderId: string;
  onSaved: () => void;
  orgSlug: string;
  providers: BlockTimeProvider[];
  zone: string;
}) {
  const [state, formAction, pending] = useActionState<TimeOffState, FormData>(
    saveTimeOffAction.bind(null, orgSlug),
    IDLE
  );
  const fields: TimeOffFieldErrors =
    state.status === "error" ? (state.fields ?? {}) : {};
  const ids = useId();

  useEffect(() => {
    if (state.status === "success") {
      onSaved();
    }
  }, [state, onSaved]);

  return (
    <form className="grid gap-4" onSubmit={keepValuesOnSubmit(formAction)}>
      <DialogHeader>
        <DialogTitle>Block this time</DialogTitle>
        <DialogDescription>
          Customers cannot book a blocked time. Dates are on the business clock
          ({zone}).
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-1">
        <Label className="font-medium" htmlFor={`${ids}-provider`}>
          Person
        </Label>
        <NativeSelect
          className="w-full [&_select]:h-11"
          defaultValue={defaultProviderId}
          id={`${ids}-provider`}
          name="providerId"
          required
        >
          {providers.map((provider) => (
            <NativeSelectOption key={provider.id} value={provider.id}>
              {provider.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <TimeField
        defaultValue={`${day}T${DEFAULT_START}`}
        error={fields.startsAt}
        id={`${ids}-starts`}
        label="Starts"
        name="startsAt"
      />
      <TimeField
        defaultValue={`${day}T${DEFAULT_END}`}
        error={fields.endsAt}
        id={`${ids}-ends`}
        label="Ends"
        name="endsAt"
      />
      <div className="space-y-1">
        <Label className="font-medium" htmlFor={`${ids}-reason`}>
          Reason (optional)
        </Label>
        <Input
          aria-describedby={fields.reason ? `${ids}-reason-error` : undefined}
          aria-invalid={fields.reason ? true : undefined}
          className={INPUT}
          id={`${ids}-reason`}
          maxLength={REASON_MAX_CHARS}
          name="reason"
          placeholder="For example: walk-in or private call"
        />
        {fields.reason ? (
          <p
            className="text-destructive text-sm font-medium"
            id={`${ids}-reason-error`}
          >
            {fields.reason}
          </p>
        ) : null}
      </div>
      <SettingsResult pending={pending} state={state} />
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Button
          className={`${TARGET} w-full sm:w-auto`}
          disabled={pending}
          size="touch"
          type="submit"
        >
          {pending ? "Blocking..." : "Block time"}
        </Button>
      </div>
    </form>
  );
}

function TimeField({
  defaultValue,
  error,
  id,
  label,
  name,
}: {
  defaultValue: string;
  error: string | undefined;
  id: string;
  label: string;
  name: string;
}) {
  const errorId = `${id}-error`;
  return (
    <div className="space-y-1">
      <Label className="font-medium" htmlFor={id}>
        {label}
      </Label>
      <Input
        aria-describedby={error ? errorId : undefined}
        aria-invalid={error ? true : undefined}
        className={INPUT}
        defaultValue={defaultValue}
        id={id}
        name={name}
        required
        type="datetime-local"
      />
      {error ? (
        <p className="text-destructive text-sm font-medium" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
