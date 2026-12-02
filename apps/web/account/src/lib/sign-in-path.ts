import { getSafeLocalReturnTo } from "@barrelsgd/auth/server";

/**
 * The sign-in address for a person whose session ended during an action.
 * `returnTo` goes through the shared allowlist (a local path, never another
 * host); anything it refuses falls back to `fallback`, so a bad value can
 * never become an open redirect.
 */
export function signInPath(
  returnTo: string,
  options: { expired?: boolean; fallback?: string } = {}
): `/signin?${string}` {
  const target = getSafeLocalReturnTo(returnTo) ?? options.fallback ?? "/";
  const params = new URLSearchParams();
  if (options.expired) params.set("sign_in", "expired");
  params.set("returnTo", target);
  return `/signin?${params}`;
}
