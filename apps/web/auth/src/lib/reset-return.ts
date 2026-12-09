import "server-only";

import type { Route } from "next";
import { cookies } from "next/headers";
import { env } from "./env";
import { getSafeReturnTo } from "./return-to";

/**
 * Where a person was heading when they asked for a password reset link (#3085).
 *
 * The emailed link carries no return address, so the page that sends the link
 * leaves it in a cookie of this browser and the reset reads it back. It holds
 * only a path or allowed address and is validated again on the way out
 * (`getSafeReturnTo`), so a changed cookie can never send the person off-site.
 * Another browser or an expired cookie simply lands on the account home.
 */
const COOKIE_NAME = "auth_reset_return";
const LIFETIME_SECONDS = 24 * 60 * 60;
const MAX_LENGTH = 1000;

export async function rememberResetReturn(
  returnTo: string | null
): Promise<void> {
  const safe = getSafeReturnTo(returnTo);
  if (!safe || safe.length > MAX_LENGTH) return;
  const jar = await cookies();
  jar.set(COOKIE_NAME, safe, {
    httpOnly: true,
    maxAge: LIFETIME_SECONDS,
    path: "/",
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
  });
}

/** Read the remembered address, validated, and forget it. */
export async function takeResetReturn(): Promise<Route | null> {
  const jar = await cookies();
  const stored = jar.get(COOKIE_NAME)?.value;
  if (stored === undefined) return null;
  jar.set(COOKIE_NAME, "", {
    httpOnly: true,
    maxAge: 0,
    path: "/",
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
  });
  return getSafeReturnTo(stored);
}
