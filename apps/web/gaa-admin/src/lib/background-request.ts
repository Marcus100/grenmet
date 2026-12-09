/**
 * Requests nobody is looking at, so they do not count as activity for the session's
 * idle timeout (#2915). The list is the server's own: the browser cannot add to it.
 * A caller may also send `x-background-request: 1`; that can only shorten a session,
 * because the server then leaves the idle clock where it was.
 */
const BACKGROUND_PATHS = ["/api/v1/notifications/unread-count"];

export function isBackgroundRequest(request: {
  headers: Headers;
  method: string;
  nextUrl: { pathname: string };
}): boolean {
  if (request.headers.get("x-background-request") === "1") return true;
  return (
    request.method === "GET" &&
    BACKGROUND_PATHS.includes(request.nextUrl.pathname.replace(/\/$/u, ""))
  );
}
