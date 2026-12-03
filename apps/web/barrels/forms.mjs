// Contact, newsletter and Notify me forms for barrels.gd. Progressive
// enhancement: the pages work as static HTML, and without JavaScript the forms
// are not sent (CSP form-action 'none', plus a noscript notice). Plain fetch to
// FastAPI. Notify me (#2495) opens an inline form on a coming-soon card.
// The only third-party script is Cloudflare Turnstile, loaded on pages with
// a form and only when a site key was configured at build time.

import { TURNSTILE_SITE_KEY } from "./turnstile-config.mjs";

// Production API. Local preview talks to a locally running FastAPI.
const API_ORIGIN =
  location.hostname === "localhost" || location.hostname === "127.0.0.1"
    ? "http://localhost:8000"
    : "https://api.barrels.gd";
// The site key names the barrels public site (organisation-owned, accepts contact).
// The site comes from the path, so the body carries no site field.
const CONTACT_URL = `${API_ORIGIN}/api/v1/contact/public/barrels/messages`;
const SUBSCRIBE_URL = `${API_ORIGIN}/api/v1/subscriptions`;
// One coming-soon app's notify route. The app id is in the path (never an address).
const notifyUrl = (appId) =>
  `${API_ORIGIN}/api/v1/subscriptions/public/apps/${encodeURIComponent(appId)}/notify`;

const TURNSTILE_SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

const MESSAGES = {
  verifying: "Verification is still running. Try again in a moment.",
  verificationFailed: "Verification failed. Please try again.",
  sending: "Sending…",
  rejected: "Check the highlighted fields and try again.",
  rateLimited:
    "Too many attempts from this connection. Wait a minute and try again.",
  failed: "We could not send this right now. Please try again later.",
  network:
    "We could not reach the server. Check your connection and try again.",
};

// Error text by HTTP status; 400 is a failed Turnstile check.
const ERROR_BY_STATUS = {
  400: MESSAGES.verificationFailed,
  422: MESSAGES.rejected,
  429: MESSAGES.rateLimited,
};

// Notify me (#2495): the same confirmation text for every 202, whatever the
// address state. A 404 means the app is no longer coming soon.
const NOTIFY_SUCCESS =
  "Check your email to confirm. Follow the link in the email to finish.";
const NOTIFY_ERRORS = {
  404: "This app is not taking sign-ups right now.",
  422: "Enter a valid email address and try again.",
};

const CONTACT_SUCCESS =
  "Thanks. Your message has been sent. We will reply to the email address you gave.";
const SUBSCRIBE_SUCCESS =
  "If this address can be subscribed, we have sent a confirmation email. Follow the link in it to finish.";

// Result values set by the API's confirm and unsubscribe redirects.
const STATUS_TEXT = {
  confirmed:
    "Thanks. Your subscription is confirmed. You will hear from us by email.",
  unsubscribed:
    "You have been unsubscribed. You will not receive more email from this list.",
  invalid:
    "This link is invalid or has expired. Subscribe again to get a new link.",
};

function problemWith(field) {
  const value = field.value.trim();
  if (!value) return field.required ? "This field is required." : "";
  if (field.type === "email" && field.validity.typeMismatch)
    return "Enter a valid email address.";
  if (field.minLength > 0 && value.length < field.minLength)
    return `Use at least ${field.minLength} characters.`;
  if (field.maxLength >= 0 && value.length > field.maxLength)
    return `Use no more than ${field.maxLength} characters.`;
  return "";
}

function showProblem(field, message) {
  const error = document.getElementById(`${field.id}-error`);
  field.setAttribute("aria-invalid", message ? "true" : "false");
  if (error) {
    error.textContent = message;
    error.hidden = !message;
  }
}

function setStatus(element, text, tone) {
  element.textContent = text;
  element.className = `form-status${tone ? ` ${tone}` : ""}`;
}

let turnstileLoad;

function loadTurnstile() {
  turnstileLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.turnstile);
    script.onerror = () => reject(new Error("Turnstile failed to load"));
    document.head.append(script);
  });
  return turnstileLoad;
}

// Adds the Turnstile widget (explicit render, interaction-only) before the
// submit button. Without a site key nothing is rendered and no token is sent.
// A deferred form (Notify me, hidden until opened) renders it when start() runs.
function setupTurnstile(form, { deferred = false } = {}) {
  const state = {
    token: "",
    widget: undefined,
    enabled: Boolean(TURNSTILE_SITE_KEY),
    started: false,
    start() {
      if (!state.enabled || state.started) return;
      state.started = true;
      const container = document.createElement("div");
      form.querySelector('button[type="submit"]').before(container);
      loadTurnstile()
        .then((turnstile) => {
          state.widget = turnstile.render(container, {
            sitekey: TURNSTILE_SITE_KEY,
            appearance: "interaction-only",
            callback: (token) => {
              state.token = token;
            },
            "error-callback": () => {
              state.token = "";
            },
            "expired-callback": () => {
              state.token = "";
            },
          });
        })
        .catch(() => {
          state.token = "";
        });
    },
    reset() {
      state.token = "";
      if (state.widget !== undefined) window.turnstile?.reset(state.widget);
    },
  };
  if (!deferred) state.start();
  return state;
}

// Options: deferred (Turnstile starts on start()), fixedSuccess (show `success`
// for every 202 rather than the API's message), errors (per-status text that
// overrides ERROR_BY_STATUS), focusStatus (move focus to the result line).
// Returns { start } so a caller can start a deferred widget when it opens.
function setupForm(
  form,
  {
    url,
    body,
    success,
    deferred = false,
    fixedSuccess = false,
    errors = {},
    focusStatus = false,
  }
) {
  const turnstile = setupTurnstile(form, { deferred });
  const status = form.querySelector(".form-status");
  const report = (text, tone) => {
    setStatus(status, text, tone);
    if (focusStatus) status.focus();
  };
  const button = form.querySelector('button[type="submit"]');
  const fields = [...form.querySelectorAll("[data-validate]")];

  // One attempt: post the JSON, report the result, then fetch a fresh token.
  const send = async (payload) => {
    button.disabled = true;
    setStatus(status, MESSAGES.sending, "");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (response.status === 202) {
        const data = await response.json().catch(() => ({}));
        form.reset();
        report(fixedSuccess ? success : (data.message ?? success), "success");
      } else {
        report(
          { ...ERROR_BY_STATUS, ...errors }[response.status] ?? MESSAGES.failed,
          "error"
        );
      }
    } catch {
      report(MESSAGES.network, "error");
    } finally {
      // Tokens are single-use: fetch a fresh one after every attempt.
      turnstile.reset();
      button.disabled = false;
    }
  };

  for (const field of fields) {
    field.addEventListener("blur", () => {
      if (field.value) showProblem(field, problemWith(field));
    });
    field.addEventListener("input", () => {
      if (field.getAttribute("aria-invalid") === "true")
        showProblem(field, problemWith(field));
    });
  }

  form.addEventListener("submit", async (event) => {
    // Never fall back to a native submit: the URL would carry the email address.
    event.preventDefault();
    const problems = fields.map((field) => [field, problemWith(field)]);
    for (const [field, message] of problems) showProblem(field, message);
    const first = problems.find(([, message]) => message);
    if (first) {
      first[0].focus();
      setStatus(status, MESSAGES.rejected, "error");
      return;
    }

    // Honeypot: a filled hidden field is treated as a bot. Show success, send nothing.
    const honeypot = form.querySelector('input[name="website"]');
    if (honeypot?.value) {
      form.reset();
      setStatus(status, success, "success");
      return;
    }

    if (turnstile.enabled && !turnstile.token) {
      setStatus(status, MESSAGES.verifying, "error");
      return;
    }

    await send(
      turnstile.enabled
        ? { ...body(form), turnstile_token: turnstile.token }
        : body(form)
    );
  });
  return { start: turnstile.start };
}

const value = (form, name) => form.elements.namedItem(name)?.value.trim() ?? "";

const contactForm = document.getElementById("contact-form");
if (contactForm)
  setupForm(contactForm, {
    url: CONTACT_URL,
    success: CONTACT_SUCCESS,
    body: (form) => ({
      name: value(form, "name"),
      email: value(form, "email"),
      subject: value(form, "subject"),
      message: value(form, "message"),
    }),
  });

const newsletterForm = document.getElementById("newsletter-form");
if (newsletterForm)
  setupForm(newsletterForm, {
    url: SUBSCRIBE_URL,
    success: SUBSCRIBE_SUCCESS,
    body: (form) => ({ list_key: "barrels", email: value(form, "email") }),
  });

const statusText = document.getElementById("status-text");
if (statusText) {
  const result = new URLSearchParams(location.search).get("result");
  if (result && Object.hasOwn(STATUS_TEXT, result))
    statusText.textContent = STATUS_TEXT[result];
}

// Notify me (#2495): each coming-soon card's link opens its inline form. The
// link keeps its newsletter href, so without JavaScript it still goes there.
// Opening starts the Turnstile widget, focus moves to the email field, Close
// or Escape returns focus to the link. Nothing is sent until the form submits.
for (const form of document.querySelectorAll("form[data-notify-form]")) {
  const id = form.dataset.notifyForm;
  const opener = document.getElementById(`notify-open-${id}`);
  const email = form.querySelector('input[name="email"]');
  const close = form.querySelector("[data-notify-close]");
  if (!(opener && email && close)) continue;
  const { start } = setupForm(form, {
    url: notifyUrl(id),
    success: NOTIFY_SUCCESS,
    fixedSuccess: true,
    deferred: true,
    focusStatus: true,
    errors: NOTIFY_ERRORS,
    body: (current) => ({ email: value(current, "email") }),
  });
  const hide = () => {
    form.hidden = true;
    opener.focus();
  };
  opener.addEventListener("click", (event) => {
    // Never follow the newsletter link here: the form is the action.
    event.preventDefault();
    form.hidden = false;
    start();
    email.focus();
  });
  close.addEventListener("click", hide);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
}
