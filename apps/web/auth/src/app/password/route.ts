import type { NextRequest, NextResponse } from "next/server";
import { legacyAccountRedirect } from "@/lib/legacy-account-redirect";

/** Password moved to account.barrels.gd (ADR-0057). See legacyAccountRedirect. */
export function GET(request: NextRequest): NextResponse {
  return legacyAccountRedirect("/security/password", request.url);
}
