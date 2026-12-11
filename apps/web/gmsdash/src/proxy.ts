import { startAppSignIn } from "@barrelsgd/auth/server";
import {
  contentSecurityPolicyNonceHeaders,
  generateNonce,
  noTransformCacheControl,
} from "@barrelsgd/ui/lib/content-security-policy";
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
 *
 * This proxy also sets the app's CSP for each request (#2348, NONCE_APPS), so
 * every answer, including the redirects, carries the same nonce.
 */
export function proxy(request: NextRequest) {
  const csp = contentSecurityPolicyNonceHeaders({
    app: "gmsdash",
    dsn: env.NEXT_PUBLIC_SENTRY_DSN,
    environment: env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    isProduction: env.NODE_ENV === "production",
    nonce: generateNonce(),
  });
  const requestHeaders = new Headers(request.headers);
  // A client-sent CSP request header must never reach Next or pick the nonce.
  requestHeaders.delete("content-security-policy");
  requestHeaders.delete("content-security-policy-report-only");
  // Next reads the nonce from the request's CSP header (enforcing, or
  // Report-Only while the app is not enforced) and puts it on its own scripts.
  const forwarded = csp[0];
  if (forwarded) {
    requestHeaders.set(forwarded.key, forwarded.value);
  }
  const withCsp = (response: NextResponse): NextResponse => {
    for (const { key, value } of csp) {
      response.headers.set(key, value);
    }
    if (csp.length > 0) {
      // Stop Cloudflare's HTML rewrites, whose scripts carry no nonce.
      response.headers.set(
        "Cache-Control",
        noTransformCacheControl(response.headers.get("Cache-Control"))
      );
    }
    return response;
  };
  const next = () =>
    withCsp(NextResponse.next({ request: { headers: requestHeaders } }));
  return route(request, next, withCsp);
}

function route(
  request: NextRequest,
  next: () => NextResponse,
  withCsp: (response: NextResponse) => NextResponse
) {
  const { pathname, search } = request.nextUrl;
  // Signed-out visitors: one hop to auth, the same response /auth/start gives.
  // A failed hand-off (sign_in=expired) stays on the page, which shows "Sign-in
  // did not finish" instead of redirecting again (that would loop).
  if (pathname === "/signin") {
    if (request.nextUrl.searchParams.get("sign_in") === "expired") {
      return next();
    }
    return withCsp(startAppSignIn(getAuthConfig(), request));
  }
  if (isPublicPath(pathname) || pathname === "/auth/logout") {
    return next();
  }
  if (!request.cookies.get(env.GMSDASH_SESSION_COOKIE_NAME)?.value) {
    const signInUrl = new URL("/signin", request.url);
    signInUrl.searchParams.set("returnTo", `${pathname}${search}`);
    return withCsp(NextResponse.redirect(signInUrl));
  }
  return next();
}

/** Skip static assets so JS/CSS chunks are not redirected to /signin. */
export const config = {
  matcher: [
    "/",
    "/((?!_next/static|_next/image|favicon\\.ico|runtime-env\\.js).*)",
  ],
};
