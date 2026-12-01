import { NextResponse } from "next/server";
import { type AccountPagePath, accountPageUrl } from "@/lib/account-links";

/**
 * A 308 from an old auth account path to its account page (ADR-0057). If the
 * account host is unknown, answer 503 with no redirect: browsers cache a 308,
 * so a wrong target would stick. The target is one fixed path, never input.
 */
export function legacyAccountRedirect(
  path: AccountPagePath,
  requestUrl: string
): NextResponse {
  const target = accountPageUrl(path);
  if (!target) {
    return new NextResponse(
      "This page has moved to the account app, which is not available right now.",
      {
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
        status: 503,
      }
    );
  }
  return NextResponse.redirect(new URL(target, requestUrl), 308);
}
