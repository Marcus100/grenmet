import { startAppSignIn } from "@barrelsgd/auth/server";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getAuthConfig } from "@/lib/auth-config";
import { env } from "@/lib/env";

const PUBLIC_PATHS = [
  "/signin",
  "/api/health",
  "/auth/start",
  "/auth/callback",
];

function isPublicPath(pathname: string): boolean {
  // The home page explains the service to visitors who have not signed in.
  if (pathname === "/") return true;
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

/**
 * Routing only: a missing session cookie goes to sign-in. Who may see which
 * organisation's data is decided by FastAPI on every call (app-scoped token plus
 * the organisation's `gmsdash` entitlement).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // Signed-out visitors: one hop to auth, the same response /auth/start gives.
  // A failed hand-off (sign_in=expired) stays on the page, which shows "Sign-in
  // did not finish" instead of redirecting again (that would loop).
  if (pathname === "/signin") {
    if (request.nextUrl.searchParams.get("sign_in") === "expired") {
      return NextResponse.next();
    }
    return startAppSignIn(getAuthConfig(), request);
  }
  if (isPublicPath(pathname) || pathname === "/auth/logout") {
    return NextResponse.next();
  }
  if (!request.cookies.get(env.GMSDASH_SESSION_COOKIE_NAME)?.value) {
    const signInUrl = new URL("/signin", request.url);
    signInUrl.searchParams.set("returnTo", `${pathname}${search}`);
    return NextResponse.redirect(signInUrl);
  }
  return NextResponse.next();
}

/** Skip static assets so JS/CSS chunks are not redirected to /signin. */
export const config = {
  matcher: [
    "/",
    "/((?!_next/static|_next/image|favicon\\.ico|runtime-env\\.js).*)",
  ],
};
