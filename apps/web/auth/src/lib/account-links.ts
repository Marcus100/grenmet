import { env } from "@/lib/env";

/**
 * Account pages that moved to account.barrels.gd (ADR-0057). Only these fixed
 * paths can be built, so a link or redirect made here is never an open redirect.
 */
export const ACCOUNT_PAGE_PATHS = [
  "/",
  "/access",
  "/apps",
  "/organisations",
  "/organisations/accept",
  "/rewards",
  "/security",
  "/security/password",
  "/security/sessions",
  "/tickets",
] as const;

export type AccountPagePath = (typeof ACCOUNT_PAGE_PATHS)[number];

/**
 * An organisation's own pages (rewards, venue code). The caller must have
 * checked every id with `isOrganisationPathId`, so only `[A-Za-z0-9_-]` reaches
 * the path and the host and the leading segments stay fixed.
 */
export type AccountOrganisationPath = `/organisations/${string}`;

/** Organisation and venue ids are `org_<hex>`, slugs or UUIDs: letters, digits, `_` and `-`. */
const PATH_ID = /^[A-Za-z0-9_-]{1,64}$/u;

export function isOrganisationPathId(value: string): boolean {
  return PATH_ID.test(value);
}

/** The account app's dev port (docs/ports.md); used only in development. */
const DEV_ACCOUNT_URL = "http://localhost:3018";

/**
 * Absolute URL of a moved account page, or null when no account host is known.
 * Production must set ACCOUNT_APP_URL: a redirect built from a guess would be
 * cached by browsers, so callers answer an error instead of redirecting.
 */
export function accountPageUrl(
  path: AccountPagePath | AccountOrganisationPath
): string | null {
  const base =
    env.ACCOUNT_APP_URL ??
    (env.NODE_ENV === "development" ? DEV_ACCOUNT_URL : undefined);
  return base ? new URL(path, base).toString() : null;
}

/** A link to a moved page. Without a known host it points at auth's home, which only links back. */
export function accountPageHref(path: AccountPagePath): string {
  return accountPageUrl(path) ?? "/";
}
