"use client";

import { type ReactNode, useRef } from "react";

interface AppSheetProps {
  /** What the sheet shows: built on the server, forms and all. */
  readonly children: ReactNode;
  /** The sheet's accessible name, for example "Events". */
  readonly label: string;
  readonly trigger: ReactNode;
  readonly triggerClassName: string;
  /** Set when the trigger has no text of its own (the three dots). */
  readonly triggerLabel?: string;
}

const SHEET =
  "mx-auto mt-auto mb-0 max-h-[85dvh] w-full max-w-full overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-popover text-popover-foreground shadow-lg backdrop:bg-black/40 sm:m-auto sm:max-w-sm sm:rounded-2xl";

/**
 * A tile's detail sheet: a button and the native `<dialog>` it opens. The
 * browser does the work (`showModal` keeps focus inside, Escape closes, focus
 * returns to the button), so the only script on the page is this click
 * handler. A sheet from the bottom edge on a phone, a centred card from `sm`.
 */
export function AppSheet({
  children,
  label,
  trigger,
  triggerClassName,
  triggerLabel,
}: AppSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        aria-haspopup="dialog"
        aria-label={triggerLabel}
        className={triggerClassName}
        onClick={() => dialog.current?.showModal()}
        type="button"
      >
        {trigger}
      </button>
      <dialog aria-label={label} className={SHEET} ref={dialog}>
        {children}
      </dialog>
    </>
  );
}
