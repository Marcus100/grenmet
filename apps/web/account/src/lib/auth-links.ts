import "server-only";

import { getAuthConfig } from "@/lib/auth-config";

/**
 * A page that still lives on auth.barrels.gd (sign-in flows: verify email,
 * Google connect). The account app never serves those paths itself.
 */
export function authPageUrl(path: `/${string}`): string {
  return new URL(path, getAuthConfig().authAppUrl).toString();
}
