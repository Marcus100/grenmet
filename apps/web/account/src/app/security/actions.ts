"use server";

import {
  authGetAccountSecurity,
  authReplaceRecoveryCodes,
  authRevokeSecuritySession,
  authTwofaActivate,
  authTwofaDisable,
  authTwofaSendCode,
  authTwofaSetup,
  authUpdatePasswordMe,
  createClient,
  messageSchema,
  userPublicSchema,
} from "@barrelsgd/api-client";
import { isAuthApiError } from "@barrelsgd/auth";
import {
  authApiFetch,
  clearSessionCookie,
  exchangeSessionForAccessToken,
  readSessionCookie,
} from "@barrelsgd/auth/server";
import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth-config";
import { reportError } from "@/lib/report-error";
import type { EmailChangeState } from "@/lib/security-types";

const API_PREFIX = /\/api\/v1(?=\/|$)/u;
// The API answers 429 when a limit on these routes is reached: a one-minute window, or
// the account lockout after repeated wrong codes or passwords (#1533), which lasts longer.
const TOO_MANY_ATTEMPTS =
  "Too many attempts. Wait a few minutes and try again.";
const SIGN_IN_TO_MANAGE = "Sign in to manage account security";
const EMAIL_PROOF_PREFIX = "email_change_proof_required: ";

const messageParser = {
  parse: (payload: unknown) => messageSchema.parse(payload),
};
const userParser = {
  parse: (payload: unknown) => userPublicSchema.parse(payload),
};

/** The person's app token, exchanged from this app's own session cookie. */
async function accessTokenFromCookie(): Promise<string> {
  const config = getAuthConfig();
  const token = await readSessionCookie(config);
  if (!token) throw new Error(SIGN_IN_TO_MANAGE);
  const session = await exchangeSessionForAccessToken(config, token);
  return session.access_token;
}

/**
 * An isolated API client per call keeps one person's bearer token out of
 * shared server state. 429 says to wait; anything else gets one generic sentence.
 */
function securityClient(accessToken: string) {
  const config = getAuthConfig();
  const client = createClient({
    baseURL: config.authApiBaseUrl,
    headers: { Authorization: `Bearer ${accessToken}` },
    options: { cache: "no-store" },
  });
  client.interceptors.request.use((request) => ({
    ...request,
    url: request.url.replace(API_PREFIX, config.authApiPrefix),
    signal: AbortSignal.timeout(10_000),
  }));
  client.interceptors.error.use((error) => {
    if (error.status === 429) {
      throw new Error(TOO_MANY_ATTEMPTS);
    }
    throw new Error(
      "Unable to update security settings. Check your code and try again."
    );
  });
  return client;
}

/** Security details, read on the server with the current session. */
export async function loadSecurity() {
  const config = getAuthConfig();
  const token = await readSessionCookie(config);
  if (!token) throw new Error(SIGN_IN_TO_MANAGE);
  const currentSession = await exchangeSessionForAccessToken(config, token);
  const security = await authGetAccountSecurity({
    client: securityClient(currentSession.access_token),
  }).unwrap();
  return {
    ...security,
    current_session_mfa_verified: Boolean(
      currentSession.session.mfa_verified_at
    ),
  };
}

export async function beginMfa() {
  return authTwofaSetup({
    client: securityClient(await accessTokenFromCookie()),
  }).unwrap();
}

export async function activateMfa(code: string, emailCode?: string) {
  return authTwofaActivate({
    body: { code, email_code: emailCode },
    client: securityClient(await accessTokenFromCookie()),
  }).unwrap();
}

/**
 * Change the password. Every session ends on success, this one included, so
 * the account cookie is cleared here.
 */
export async function changeAccountPassword(
  currentPassword: string,
  newPassword: string
) {
  await authUpdatePasswordMe({
    body: { current_password: currentPassword, new_password: newPassword },
    client: securityClient(await accessTokenFromCookie()),
  }).unwrap();
  await clearSessionCookie(getAuthConfig());
}

/** What adding a first password came to. `needs_code` means the session's proof ran
 * out: show the emailed-code field. */
export type AddPasswordResult =
  | { status: "added" }
  | { status: "needs_code" }
  | { status: "error"; error: string };

const PASSWORD_PROOF_REQUIRED = "password_proof_required";

/** Email a 6-digit code to the account address, for a session whose proof is old. */
export async function sendAddPasswordCodeAction(): Promise<EmailChangeState> {
  const config = getAuthConfig();
  const sessionToken = await readSessionCookie(config);
  if (!sessionToken) redirect("/signin");
  try {
    const { access_token: accessToken } = await exchangeSessionForAccessToken(
      config,
      sessionToken
    );
    await authApiFetch(config, "/auth/users/me/password/code", messageParser, {
      accessToken,
      method: "POST",
    });
  } catch (error) {
    reportError(error, "account-security-password-code");
    return {
      error: isAuthApiError(error)
        ? error.detail
        : "Unable to send a code. Try again.",
      codeSent: false,
    };
  }
  return { error: null, codeSent: true };
}

/** Add the first password to an email-code account. No current password; the API
 * wants fresh proof of the mailbox or `emailCode`. This session stays signed in. */
export async function addAccountPassword(
  newPassword: string,
  emailCode?: string
): Promise<AddPasswordResult> {
  const config = getAuthConfig();
  const sessionToken = await readSessionCookie(config);
  if (!sessionToken) redirect("/signin");
  const body: Record<string, string> = { new_password: newPassword };
  if (emailCode) body.email_code = emailCode;
  try {
    const { access_token: accessToken } = await exchangeSessionForAccessToken(
      config,
      sessionToken
    );
    await authApiFetch(config, "/auth/users/me/password", messageParser, {
      accessToken,
      body,
      method: "POST",
    });
  } catch (error) {
    if (isAuthApiError(error) && error.code === PASSWORD_PROOF_REQUIRED) {
      return { status: "needs_code" };
    }
    reportError(error, "account-security-add-password");
    if (isAuthApiError(error) && error.status === 429) {
      return { status: "error", error: TOO_MANY_ATTEMPTS };
    }
    return {
      status: "error",
      error:
        isAuthApiError(error) && error.status < 500
          ? error.detail
          : "Unable to add your password. Try again.",
    };
  }
  return { status: "added" };
}

/** `password` is undefined for an email-code account, which has none to confirm. */
export async function replaceRecoveryCodes(
  password: string | undefined,
  code: string
) {
  return authReplaceRecoveryCodes({
    body: { password, code },
    client: securityClient(await accessTokenFromCookie()),
  }).unwrap();
}

/**
 * Turn two-step off. `password` is undefined for an email-code account, which
 * sends `emailCode` instead (from `sendTwoStepCode`).
 */
export async function disableMfa(
  password: string | undefined,
  code: string,
  emailCode?: string
) {
  return authTwofaDisable({
    body: { password, code, email_code: emailCode },
    client: securityClient(await accessTokenFromCookie()),
  }).unwrap();
}

/** Email a 6-digit code to an account that has no password (#3080). */
export async function sendTwoStepCode() {
  await authTwofaSendCode({
    client: securityClient(await accessTokenFromCookie()),
  }).unwrap();
}

export async function revokeSecuritySession(id: string) {
  return authRevokeSecuritySession({
    path: { session_id: id },
    client: securityClient(await accessTokenFromCookie()),
  }).unwrap();
}

/** Changing the sign-in email needs proof (#1535): the current password, or for an
 * account with no password a code emailed to the current address. The server
 * message begins with a stable code; show the reason after it. */
function describeEmailChangeError(error: unknown): string {
  if (!isAuthApiError(error)) return "Unable to change your email. Try again.";
  if (error.detail.startsWith(EMAIL_PROOF_PREFIX)) {
    return error.detail.slice(EMAIL_PROOF_PREFIX.length);
  }
  return error.detail;
}

/** Account with no password: email a code to the current address first. */
export async function sendEmailChangeCodeAction(): Promise<EmailChangeState> {
  const config = getAuthConfig();
  const sessionToken = await readSessionCookie(config);
  if (!sessionToken) redirect("/signin");
  try {
    const { access_token: accessToken } = await exchangeSessionForAccessToken(
      config,
      sessionToken
    );
    await authApiFetch(
      config,
      "/auth/users/me/email-change/code",
      messageParser,
      { accessToken, method: "POST" }
    );
  } catch (error) {
    reportError(error, "account-security-email-code");
    return {
      error: isAuthApiError(error)
        ? error.detail
        : "Unable to send a code. Try again.",
      codeSent: false,
    };
  }
  return { error: null, codeSent: true };
}

/** Change the sign-in email. Send `current_password`, or `email_code` for an account
 * with no password. Every session is signed out on success, so the cookie is cleared
 * here and the person signs in again, back on this page. */
export async function changeEmailAction(
  _previousState: EmailChangeState,
  formData: FormData
): Promise<EmailChangeState> {
  const email = readString(formData, "email");
  const currentPassword = readString(formData, "current_password");
  const emailCode = readString(formData, "email_code");
  if (!email) {
    return { error: "Enter your new email address.", codeSent: false };
  }
  if (!(currentPassword || emailCode)) {
    return {
      error: "Enter your current password to change your email address.",
      codeSent: false,
    };
  }
  const body: Record<string, string> = { email };
  if (currentPassword) body.current_password = currentPassword;
  if (emailCode) body.email_code = emailCode;

  const config = getAuthConfig();
  const sessionToken = await readSessionCookie(config);
  if (!sessionToken) redirect("/signin");
  try {
    const { access_token: accessToken } = await exchangeSessionForAccessToken(
      config,
      sessionToken
    );
    await authApiFetch(config, "/auth/users/me", userParser, {
      accessToken,
      body,
      method: "PATCH",
    });
  } catch (error) {
    reportError(error, "account-security-email-change");
    return { error: describeEmailChangeError(error), codeSent: false };
  }
  await clearSessionCookie(config);
  // A cookie change inside a Server Action re-renders the page it was sent from.
  // Send the person to sign in again, back to this page: a fixed path, no input.
  redirect("/signin?returnTo=%2Fsecurity");
}

function readString(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}
