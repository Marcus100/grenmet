import { MeTab as SharedMeTab } from "@barrelsgd/pwa-kit/components/me-tab";
import type { PunchOutbox } from "@barrelsgd/pwa-kit/lib/punch-outbox";
import { useMemo } from "react";
import { SECONDARY_BUTTON } from "@/components/buttons";
import { meSource } from "@/lib/me-source";
import type { JanitorSession, Person } from "@/lib/session";
import { clearQueuedPunches } from "@/lib/use-punch-outbox";

interface MeTabProps {
  readonly busy: boolean;
  readonly onSignOut: () => void;
  /** The outbox made above the tabs (usePunchOutbox). */
  readonly outbox: PunchOutbox;
  readonly person: Person;
  readonly session: JanitorSession;
}

/**
 * Me: the shared Me tab of every department app (packages/pwa-kit, #2890) above
 * who is signed in and Sign out. Queued clock-in punches live in sessionStorage,
 * not localStorage: this app keeps nothing on the phone past the tab
 * (apps/pwa/janitor/AGENTS.md). They are cleared on sign-out.
 */
export function MeTab({
  busy,
  onSignOut,
  outbox,
  person,
  session,
}: MeTabProps) {
  const source = useMemo(() => meSource(session), [session]);

  function signOut() {
    outbox.clear();
    clearQueuedPunches();
    onSignOut();
  }

  return (
    <section aria-labelledby="me-title" className="flex flex-col gap-5">
      <h2 className="text-2xl font-semibold tracking-tight" id="me-title">
        Me
      </h2>
      <dl className="bg-pwa-surface flex flex-col gap-3 rounded-xl p-4 text-lg">
        <div className="flex flex-col">
          <dt className="text-pwa-muted text-base">Name</dt>
          <dd className="font-semibold">{person.fullName || "Not set"}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-pwa-muted text-base">Email</dt>
          <dd className="font-semibold break-all">{person.email}</dd>
        </div>
      </dl>
      {/* TODO(#2892): show clock-in once cleaners have a janitorial clock-in;
          the HR clock refuses people with no HR employment and roster. */}
      <SharedMeTab
        clock={false}
        outbox={outbox}
        source={source}
        text={{ title: "Work" }}
      />
      <button
        className={SECONDARY_BUTTON}
        disabled={busy}
        onClick={signOut}
        type="button"
      >
        {busy ? "Signing out…" : "Sign out"}
      </button>
    </section>
  );
}
