import "server-only";

import { authCurrentTermsResponseSchema } from "@barrelsgd/api-client";
import { authApiFetch } from "@barrelsgd/auth/server";
import { getAuthConfig } from "./auth-config";

/**
 * The versions in force, read from the API when a visitor presses the sign-up button
 * (the email code request or the Google start) and sent back with it (#3419).
 */
export function currentTermsVersions() {
  return authApiFetch(
    getAuthConfig(),
    "/auth/terms/current",
    authCurrentTermsResponseSchema,
    { method: "GET" }
  );
}
