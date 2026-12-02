// Which console key opens which section (ADR-0070). Display and page-level checks
// only: FastAPI re-checks its own key on every call, so this never grants anything.

/** The key that lets a person into the console at all (ADR-0070 section 1). */
export const CONSOLE_ACCESS_KEY = "app.barrels-admin.access";

/** `any`: every console person. `superuser`: superusers only. Otherwise one key. */
export type SectionAccess = "any" | "superuser" | (string & {});

export interface ConsoleHolder {
  readonly isSuperuser: boolean;
  readonly keys: readonly string[];
}

export function canOpen(holder: ConsoleHolder, access: SectionAccess): boolean {
  if (holder.isSuperuser) return true;
  if (access === "superuser") return false;
  if (access === "any") return true;
  return holder.keys.includes(access);
}

/** Longest section prefix first, so `/bookings/listings` never falls back to a shorter one. */
const SECTION_ACCESS: readonly (readonly [string, SectionAccess])[] = [
  ["/organisations", "organisations.platform.manage"],
  ["/moderation", "moderation.organisers.read"],
  ["/bookings/listings", "bookings.listing.approve"],
  ["/audit", "audit.entries.read"],
  ["/people", "user.read.all"],
  ["/roles", "superuser"],
  ["/invoices", "billing.invoice.read"],
  ["/receivables", "billing.invoice.read"],
  ["/customers", "billing.invoice.read"],
  ["/payments", "billing.manage"],
  ["/flags", "feature_flags.manage"],
  ["/superusers", "superuser"],
];

/** The access a path needs. An unlisted path (the overview) is open to any console person. */
export function accessForPath(path: string): SectionAccess {
  const match = SECTION_ACCESS.find(
    ([prefix]) => path === prefix || path.startsWith(`${prefix}/`)
  );
  return match ? match[1] : "any";
}
