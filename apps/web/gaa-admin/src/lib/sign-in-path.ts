import type { Route } from "next";
import { getSafeLocalReturnTo } from "@/lib/auth-redirect";

/**
 * Where to send a person whose session is over: sign-in, then back to the page they
 * were on. Only a local path is kept (`getSafeLocalReturnTo`), so a forged header
 * cannot make sign-in redirect off site.
 */
export function signInPath(returnTo: string | null): Route {
  const safe = getSafeLocalReturnTo(returnTo);
  return (
    safe && safe !== "/"
      ? `/signin?${new URLSearchParams({ returnTo: safe })}`
      : "/signin"
  ) as Route;
}
