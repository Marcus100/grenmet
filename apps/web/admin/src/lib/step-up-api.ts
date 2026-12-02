import "server-only";

import { type StepUpRequest, stepUpPublicSchema } from "@barrelsgd/api-client";
import { authApiFetch } from "@barrelsgd/auth/server";
import { getAuthConfig } from "@/lib/auth-config";

/** Verifies an authenticator code on this admin session (`POST /auth/sessions/me/step-up`). */
export function verifyStepUp(accessToken: string, body: StepUpRequest) {
  return authApiFetch(
    getAuthConfig(),
    "/auth/sessions/me/step-up",
    stepUpPublicSchema,
    { accessToken, method: "POST", body }
  );
}
