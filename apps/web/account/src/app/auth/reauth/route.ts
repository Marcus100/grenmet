import {
  clearSessionCookieOnResponse,
  logoutAllSessions,
  readSessionCookie,
} from "@barrelsgd/auth/server";
import { NextResponse } from "next/server";
import { getAuthConfig } from "@/lib/auth-config";
import { REAUTH_RETURN_FIELD, reauthReturnPath } from "@/lib/reauth";
import { reportError } from "@/lib/report-error";
import { isSameOrigin } from "@/lib/request-guards";

/** The posted form, or null for a body that is not one (the default page then). */
async function readForm(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

/**
 * A fresh sign-in before deleting the account (#2272). The API counts a
 * session's original sign-in, and a handoff from a live auth.barrels.gd session
 * keeps that time, so sending the person to /auth/start alone would hand the
 * same old sign-in back. Every session ends first (as "sign out everywhere"),
 * this app's cookie is cleared on the response, and sign-in starts again with
 * the page that asked as the way back: only an exact `REAUTH_RETURN_PATHS`
 * entry, else the delete page. Staff whose session lacks the authenticator check
 * use it too (#2366): the next sign-in asks for the authenticator again.
 */
export async function POST(request: Request): Promise<NextResponse> {
  // Only this host's own pages may sign everyone out: another
  // *.barrels.gd host is the same site and would carry the cookie.
  if (!isSameOrigin(request.headers)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const returnTo = reauthReturnPath(
    (await readForm(request))?.get(REAUTH_RETURN_FIELD)
  );
  const config = getAuthConfig();
  const sessionToken = await readSessionCookie(config);
  if (sessionToken) {
    try {
      await logoutAllSessions(config, sessionToken);
    } catch (error) {
      // An expired or revoked session needs no ending; anything else is noted.
      reportError(error, "account-reauth");
    }
  }
  const target = new URL("/auth/start", request.url);
  target.searchParams.set("returnTo", returnTo);
  const response = NextResponse.redirect(target, 303);
  clearSessionCookieOnResponse(config, response);
  return response;
}
