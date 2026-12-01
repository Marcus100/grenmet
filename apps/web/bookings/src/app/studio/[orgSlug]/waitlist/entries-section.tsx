import type { BookingWaitlistEntry } from "@barrelsgd/api-client";
import { CARD } from "@/components/studio/studio-ui";
import { WAITLIST_MAX_ENTRIES } from "@/lib/waitlist-paging";
import { EntryRow } from "./entry-row";

/**
 * The people waiting for one service on one day. Always renders: with nobody
 * on it, it says so (the owner rule: an empty section is still shown).
 */
export function EntriesSection({
  editable,
  enabled,
  entries,
  failure,
  orgSlug,
  providerNames,
  timeZone,
  title,
  truncated,
}: {
  editable: boolean;
  enabled: boolean | null;
  entries: BookingWaitlistEntry[];
  /** The words for a failed read; null when the list was read. */
  failure: string | null;
  orgSlug: string;
  providerNames: Map<string, string>;
  timeZone: string;
  title: string;
  /** More entries exist than the list shows (the safety cap was reached). */
  truncated: boolean;
}) {
  return (
    <section
      aria-labelledby="waitlist-list-title"
      className={`${CARD} space-y-4`}
    >
      <h2 className="text-lg font-semibold" id="waitlist-list-title">
        {title}
      </h2>
      {failure ? (
        <p className="text-destructive" role="alert">
          {failure}
        </p>
      ) : null}
      {failure === null && entries.length === 0 ? (
        <div className="space-y-2">
          <p className="font-medium">Nobody is waiting for this day.</p>
          <p className="text-muted-foreground text-sm">
            When a customer asks for a fully booked day, they appear here.
          </p>
          {enabled === false ? (
            <p className="text-muted-foreground text-sm">
              The waitlist is off, so no one can join it.
            </p>
          ) : null}
        </div>
      ) : null}
      {truncated ? (
        <p className="text-muted-foreground text-sm" role="status">
          Only the first {WAITLIST_MAX_ENTRIES.toLocaleString("en-GB")} people
          for this day are shown.
        </p>
      ) : null}
      {entries.length > 0 ? (
        <ol className="divide-border divide-y">
          {entries.map((entry) => (
            <EntryRow
              editable={editable}
              entry={entry}
              key={entry.id}
              orgSlug={orgSlug}
              providerName={
                entry.provider_id
                  ? (providerNames.get(entry.provider_id) ?? "One person")
                  : "Anyone"
              }
              timeZone={timeZone}
            />
          ))}
        </ol>
      ) : null}
      {editable ? null : (
        <p className="text-muted-foreground text-sm">
          You can see the waitlist. Ask an owner or admin to remove someone.
        </p>
      )}
    </section>
  );
}
