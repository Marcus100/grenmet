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
  // One line with the fixed reason only, so each cause can be counted.
  process.stdout.write(`auth-google sign-in failed reason=${reason}\n`);
  const destination = new URL(FAILURE_PAGE, env.AUTH_APP_URL);
  destination.searchParams.set("reason", reason);
  return NextResponse.redirect(destination);
}

export async function GET(request: NextRequest) {
  const jar = await cookies();
  const binding = jar.get("google_binding")?.value;
  jar.delete("google_binding");
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const state = params.get("state");
  // Expected outcomes, so nothing is reported. Google's `error` text is never echoed.
  if (params.get("error") === "access_denied" || !code) {
    return failureRedirect("cancelled");
  }
  if (!binding) {
    return failureRedirect("expired");
  }
  if (!state) {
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
