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

// How long a submit waits for the Turnstile token before giving up (#2644).
export const TOKEN_WAIT_MS = 15_000;

// Shown while a submit waits for the token, and when the wait fails.
export const CHECKING_TEXT = "Checking…";
export const CHECK_FAILED_TEXT =
  "We could not check this browser. Please try again, or use the newsletter link.";

// Holds the Turnstile token and lets a submit wait for it (#2644). The widget's
// callbacks call provide(token) and fail(); a submit with no token calls
// wait(), which resolves to { token } when the callback fires, or to
// { error: "timeout" | "widget" } after timeoutMs or an error-callback. Timers
// are injected so node:test can drive them; the browser passes its own.
// A failure with nobody waiting is remembered (failed), so the next wait()
// fails at once instead of waiting out the timer; provide() or clear() (the
// widget reset) forgets it, so a failure is never permanent.
export function createTokenGate({
  timeoutMs = TOKEN_WAIT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let token = "";
  let failed = false;
  let waiters = [];
  const settle = (result) => {
    const current = waiters;
    waiters = [];
    for (const done of current) done(result);
  };
  return {
    get token() {
      return token;
    },
    get failed() {
      return failed;
    },
    provide(next) {
      token = next;
      if (next) failed = false;
      if (next) settle({ token: next });
    },
    clear() {
      token = "";
      failed = false;
    },
    fail() {
      token = "";
      failed = true;
      settle({ error: "widget" });
    },
    wait() {
      if (token) return Promise.resolve({ token });
      if (failed) return Promise.resolve({ error: "widget" });
      return new Promise((resolve) => {
        const timer = setTimer(() => {
          waiters = waiters.filter((done) => done !== finish);
          resolve({ error: "timeout" });
        }, timeoutMs);
        const finish = (result) => {
          clearTimer(timer);
          resolve(result);
        };
        waiters.push(finish);
      });
    },
  };
}
