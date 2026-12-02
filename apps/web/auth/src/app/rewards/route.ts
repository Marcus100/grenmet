import type { NextRequest, NextResponse } from "next/server";
import { legacyAccountRedirect } from "@/lib/legacy-account-redirect";

/** rewards moved to account.barrels.gd (ADR-0057). See legacyAccountRedirect. */
export function GET(request: NextRequest): NextResponse {
  return legacyAccountRedirect("/rewards", request.url);
}
