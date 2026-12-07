import { SECONDARY_BUTTON } from "@/components/buttons";
import type { Person } from "@/lib/session";

/** What the shared Me tab will hold (ADR-0079 decision 2), shown before it exists. */
const COMING = [
  "Clock in and out",
  "My roster",
  "Leave",
  "Payslip (employees only)",
  "Notices and warnings",
] as const;

interface MeTabProps {
  readonly busy: boolean;
  readonly onSignOut: () => void;
  readonly person: Person;
}

/**
 * Me: who is signed in, and sign out. The shared Me tab of every department app
 * is built once in packages/pwa-kit (issue #2890); until it lands, its sections
 * are listed here as not yet available, never hidden.
 */
export function MeTab({ busy, onSignOut, person }: MeTabProps) {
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
      <section
        aria-labelledby="me-coming-title"
        className="border-pwa-rule flex flex-col gap-2 rounded-xl border-2 p-4"
      >
        <h3 className="text-lg font-semibold" id="me-coming-title">
          Coming to Me
        </h3>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-lg">
          {COMING.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="text-pwa-muted text-base">
          Not available yet. They arrive with the shared Me tab (issue #2890).
        </p>
      </section>
      <button
        className={SECONDARY_BUTTON}
        disabled={busy}
        onClick={onSignOut}
        type="button"
      >
        {busy ? "Signing out…" : "Sign out"}
      </button>
    </section>
  );
}
