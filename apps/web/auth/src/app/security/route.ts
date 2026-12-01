import { type NextRequest, NextResponse } from "next/server";
import { accountPageUrl } from "@/lib/account-links";

/**
 * Security moved to account.barrels.gd (ADR-0057). A 308 keeps emailed links and
 * bookmarks working. The target is a fixed path from accountPageUrl, never input.
 */
export function GET(request: NextRequest): NextResponse {
  return NextResponse.redirect(
    new URL(accountPageUrl("/security"), request.url),
    308
  );
}
