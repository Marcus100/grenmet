import "server-only";

import {
  authAcceptMyTermsResponseSchema,
  authGetMyTermsResponseSchema,
  type TermsAccept,
} from "@barrelsgd/api-client";
import { authApiFetch } from "@barrelsgd/auth/server";
import type { Route } from "next";
import { getAuthConfig } from "./auth-config";
import { reportError } from "./report-error";
import { exchangeSessionForAccessToken, isAuthApiError } from "./session";
import { signInPath } from "./sign-in-links";
import { agreedVersions } from "./terms";

export const AGREE_PATH = "/agree";

/**
 * The "Agree" screen, when the signed-in account has not agreed to the current Terms
 * and Privacy Notice (a new version, or an account made before they were recorded);
 * null when it has. A failed lookup also gives null: a sign-in must never fail
 * because this check could not run, and the next sign-in asks again (#3419).
 */
export async function agreeDestination(
  accessToken: string,
  returnTo: Route | null
): Promise<Route | null> {
  try {
    const status = await authApiFetch(
      getAuthConfig(),
      "/auth/users/me/terms",
      authGetMyTermsResponseSchema,
      { accessToken, method: "GET" }
    );
    return status.needs_acceptance
      ? signInPath(AGREE_PATH, { returnTo })
      : null;
  } catch (error) {
    if (!isAuthApiError(error) || error.status >= 500) {
      reportError(error, "auth-terms-status");
    }
    return null;
  }
}

/** As `agreeDestination`, from the session cookie's token. */
export async function agreeDestinationForSession(
  sessionToken: string,
  returnTo: Route | null
): Promise<Route | null> {
  try {
    const { access_token } = await exchangeSessionForAccessToken(sessionToken);
    return await agreeDestination(access_token, returnTo);
  } catch {
    return null;
  }
}

/** Record agreement to the versions this build showed. A 409 means they changed. */
export function acceptTerms(accessToken: string) {
  const body: TermsAccept = { ...agreedVersions };
  return authApiFetch(
    getAuthConfig(),
    "/auth/users/me/terms",
    authAcceptMyTermsResponseSchema,
    { accessToken, body, method: "POST" }
  );
}
