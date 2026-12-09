import { startAppSignIn } from "@barrelsgd/auth/server";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  getAuthApiBaseUrl,
  getAuthApiPrefix,
  getAuthConfig,
  getSessionCookieName,
} from "@/lib/auth-config";
import { capDeskDestination } from "@/lib/cap-desk-paths";
import { getCapDeskCutoverUrl } from "@/lib/env";

/** Request header the proxy sets so server layouts know where to return to. */
export const RETURN_TO_HEADER = "x-return-to";

const PUBLIC_PATHS = [
  "/signin",
  "/api",
  "/auth/start",
  "/auth/callback",
  "/auth/logout",
  "/auth/logout-all",
];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const path = pathname === "" ? "/" : pathname;
  const desk = capDeskDestination(path, getCapDeskCutoverUrl());
  if (desk) {
    desk.search = search;
    return NextResponse.redirect(desk, 307);
  }

  // Runtime routing only: FastAPI validates cookies and CSRF. This avoids
  // baking environment-specific API hosts into the standalone build.
  let upstreamPath: string | null = null;
  if (path === "/_backend/browser-session")
    upstreamPath = "/auth/browser/session";
  else if (path.startsWith("/_backend/weather/")) {
    upstreamPath = `/wxproducts/${path.slice("/_backend/weather/".length)}`;
  }
  if (path.startsWith("/_backend/wxwatch/")) {
    upstreamPath = `/wxwatch/${path.slice("/_backend/wxwatch/".length)}`;
  }
  if (upstreamPath) {
    const target = new URL(
      `${getAuthApiPrefix()}${upstreamPath}`,
      getAuthApiBaseUrl()
    );
    target.search = search;
    return NextResponse.rewrite(target);
  }
  const sessionToken = request.cookies.get(getSessionCookieName())?.value;

  // Signed-out visitors: one hop to auth, the same response /auth/start gives.
  // A failed hand-off (sign_in=expired) stays on the page, which shows "Sign-in
  // did not finish" instead of redirecting again (that would loop).
  if (path === "/signin") {
    if (request.nextUrl.searchParams.get("sign_in") === "expired") {
      return NextResponse.next();
    }
    return startAppSignIn(getAuthConfig(), request);
  }

  if (isPublicPath(path)) {
    return NextResponse.next();
  }

  if (!sessionToken) {
    const signInUrl = new URL("/signin", request.url);
    signInUrl.searchParams.set("returnTo", `${path}${search}`);
    return NextResponse.redirect(signInUrl);
  }

  // The layout cannot see the address. When the session turns out to be over
  // (absolute lifetime or idle timeout, #2915) it sends the person to sign in
  // and back to this page, using this header.
  const forwarded = new Headers(request.headers);
  forwarded.set(RETURN_TO_HEADER, `${path}${search}`);
  return NextResponse.next({ request: { headers: forwarded } });
}

/**
 * Only run proxy on app routes; exclude static assets so JS/CSS chunks are not
 * redirected to /signin.
 *
 * `wxwatch/.*\.` exempts the archive files under `public/wxwatch/` — anything
 * with a dot in it, i.e. a filename. next/image fetches those server-side
 * without the session cookie, so redirecting them to /signin makes every image
 * fail to render. The `/wxwatch` pages carry no dot and stay behind auth.
 */
export const config = {
  matcher: [
    "/",
    // maplibre-gl-worker.mjs: the map's web worker (src/lib/maplibre-worker.ts);
    // a redirect to /signin would leave every map blank.
    "/((?!_next/static|_next/image|favicon\\.ico|runtime-env\\.js|maplibre-gl-worker\\.mjs|images/|wxwatch/.*\\.).*)",
  ],
};
