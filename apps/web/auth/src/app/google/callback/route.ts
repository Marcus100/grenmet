import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env";
import {
  classifyGoogleFailure,
  failureForOutcome,
  type GoogleSignInFailure,
} from "@/lib/google-failure";
import { googleComplete, modernCookieOptions } from "@/lib/modern-auth";
import { reportError } from "@/lib/report-error";

/** The styled page that explains the failure and offers the next steps. */
const FAILURE_PAGE = "/google/sign-in-failed";

function failureRedirect(reason: GoogleSignInFailure): NextResponse {
  const destination = new URL(FAILURE_PAGE, env.AUTH_APP_URL);
  destination.searchParams.set("reason", reason);
  return NextResponse.redirect(destination);
}

export async function GET(request: NextRequest) {
  const jar = await cookies();
  const binding = jar.get("google_binding")?.value;
  jar.delete("google_binding");
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  // Cancelled or expired: an expected outcome, so nothing is reported.
  if (!(binding && code && state)) {
    return failureRedirect("failed");
  }
  try {
    const result = await googleComplete({
      code,
      state,
      browser_binding: createHash("sha256").update(binding).digest("hex"),
    });
    jar.set("google_challenge", result.challenge, modernCookieOptions);
    const destination = new URL("/google/confirm", env.AUTH_APP_URL);
    destination.searchParams.set("mfa", result.requires_totp ? "1" : "0");
    return NextResponse.redirect(destination);
  } catch (error) {
    const outcome = classifyGoogleFailure(error);
    if (outcome === "unexpected") {
      reportError(error, "auth-google");
    }
    return failureRedirect(failureForOutcome(outcome));
  }
}
