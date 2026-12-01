import "server-only";

import { userPublicSchema } from "@barrelsgd/api-client";
import { authApiFetch } from "@barrelsgd/auth/server";
import { getAuthConfig } from "@/lib/auth-config";

const parser = {
  parse: (payload: unknown) => userPublicSchema.parse(payload),
};

/**
 * The signed-in person's own account record: username, member-since date,
 * staff request and registration state. Read on the server with their token.
 */
export function getMyUser(accessToken: string) {
  return authApiFetch(getAuthConfig(), "/auth/users/me", parser, {
    accessToken,
  });
}

/** Ask for staff access (ADR-0017). The API records the request; an admin approves it. */
export function requestStaffAccess(accessToken: string) {
  return authApiFetch(
    getAuthConfig(),
    "/auth/users/me/staff-access-request",
    parser,
    { accessToken, method: "POST" }
  );
}
