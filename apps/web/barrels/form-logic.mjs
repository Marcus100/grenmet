// Pure rules behind the barrels.gd forms (#2495). No DOM and no globals here,
// so node:test can check them directly. forms.mjs uses them in the browser.

// Notify me: the same confirmation for every 202, whatever the address state.
export const NOTIFY_SUCCESS =
  "Check your email to confirm. Follow the link in the email to finish.";

// Result text by status. 0 is a network failure (no response at all).
const RESULT_TEXT = {
  0: "We could not reach the server. Check your connection and try again.",
  400: "Verification failed. Please try again.",
  404: "This app is not taking sign-ups right now.",
  422: "Enter a valid email address and try again.",
  429: "Too many attempts from this connection. Wait a minute and try again.",
};
const FAILED_TEXT = "We could not send this right now. Please try again later.";

// The notify route for one coming-soon app. The app id goes in the path, and
// the address never does: it is posted in the JSON body only.
export function notifyRoute(apiOrigin, appId) {
  return `${apiOrigin}/api/v1/subscriptions/public/apps/${encodeURIComponent(appId)}/notify`;
}

// The line shown for a Notify me attempt. A 202 is always NOTIFY_SUCCESS,
// whatever the server's own message says.
export function notifyResultText(status) {
  if (status === 202) return NOTIFY_SUCCESS;
  return RESULT_TEXT[status] ?? FAILED_TEXT;
}

// Adds the Turnstile token to a request body when the site has Turnstile on.
export function withToken(payload, turnstileEnabled, token) {
  return turnstileEnabled ? { ...payload, turnstile_token: token } : payload;
}

// True when a submit must wait for the widget: Turnstile is on and no token yet.
export function awaitingToken(turnstileEnabled, token) {
  return turnstileEnabled && !token;
}
