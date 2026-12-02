import type { NextRequest, NextResponse } from "next/server";
import { legacyAccountRedirect } from "@/lib/legacy-account-redirect";

/**
 * The invitation link in emails sent before the move still points here. The
 * query string, with the token, is carried over to the account app.
 */
export function GET(request: NextRequest): NextResponse {
  return legacyAccountRedirect("/organisations/accept", request.url);
}
