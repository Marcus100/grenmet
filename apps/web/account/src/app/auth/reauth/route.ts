import {
  clearSessionCookieOnResponse,
  logoutAllSessions,
  readSessionCookie,
} from "@barrelsgd/auth/server";
import { NextResponse } from "next/server";
import { getAuthConfig } from "@/lib/auth-config";
import { reportError } from "@/lib/report-error";

/** The one page that asks for a fresh sign-in today. A fixed path, never input. */
const REAUTH_RETURN_TO = "/delete-account";

/**
 * A fresh sign-in before deleting the account (#2272). The API counts a
 * session's original sign-in, and a handoff from a live auth.barrels.gd session
 * keeps that time, so sending the person to /auth/start alone would hand the
 * same old sign-in back. Every session ends first (as "sign out everywhere"),
 * this app's cookie is cleared on the response, and sign-in starts again with
 * the delete page as the way back.
 */
export async function POST(request: Request): Promise<NextResponse> {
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
  target.searchParams.set("returnTo", REAUTH_RETURN_TO);
  const response = NextResponse.redirect(target, 303);
  clearSessionCookieOnResponse(config, response);
  return response;
}
