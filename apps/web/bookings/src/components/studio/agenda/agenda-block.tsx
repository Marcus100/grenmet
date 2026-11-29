"use client";

// One blocked time in the agenda's day list. It is not a booking: no link, no
// status badge, a dashed outline and the words "Time blocked", so the two never
// look alike. The time shown is this day's part of the block ("From 6:00 PM",
// "All day", "Until 9:00 AM"), so a block over several days reads correctly on
// each day. Owners and admins can undo it here; the undo is the same confirm
// dialog Settings uses, and success refreshes the agenda.

import type { BookingExceptionPublic } from "@barrelsgd/api-client";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { RemoveTimeOff } from "@/components/studio/settings/time-off";
import { blockPartLabel, blockPartOn } from "@/lib/agenda-blocks";
import type { ActionState } from "@/lib/studio-action-state";
import { spanLabel } from "@/lib/time-off";

export interface AgendaBlockProps {
  block: BookingExceptionPublic;
  canManage: boolean;
  /** The agenda day this row sits on, "YYYY-MM-DD" on the business clock. */
  day: string;
  orgSlug: string;
  providerName: string | undefined;
  timezone: string;
}

export function AgendaBlock({
  block,
  canManage,
  day,
  orgSlug,
  providerName,
  timezone,
}: AgendaBlockProps) {
  const router = useRouter();
  const onRemoved = useCallback(
    (state: ActionState) => {
      if (state.status === "success") {
        router.refresh();
      }
    },
    [router]
  );
  const part = blockPartLabel(blockPartOn(block, day, timezone));

  return (
    <div className="border-foreground/40 bg-muted/60 grid gap-2 rounded-2xl border border-dashed p-3 md:grid-cols-[13rem_1fr_auto] md:items-center">
      <span className="text-foreground font-semibold">{part}</span>
      <span className="min-w-0">
        <span className="text-foreground block font-medium">
          Time blocked
          {providerName ? ` for ${providerName}` : ""}
        </span>
        <span className="text-foreground/80 block text-sm break-words">
          {block.reason ?? "No reason given. Customers cannot book this time."}
        </span>
      </span>
      {canManage ? (
        <span className="flex flex-wrap gap-2">
          <RemoveTimeOff
            exceptionId={block.id}
            onRemoved={onRemoved}
            orgSlug={orgSlug}
            span={spanLabel(block, timezone)}
            triggerLabel="Remove block"
          />
        </span>
      ) : null}
    </div>
  );
}
