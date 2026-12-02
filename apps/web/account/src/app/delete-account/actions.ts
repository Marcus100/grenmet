"use server";

import {
  authDeleteUserMe,
  createClient,
  ResponseError,
  type UserDeleteMe,
} from "@barrelsgd/api-client";
import { clearSessionCookie } from "@barrelsgd/auth/server";
import { redirect } from "next/navigation";
import { getAuthConfig } from "@/lib/auth-config";
import {
  CONFIRM_FIELD,
  DELETE_CONFIRMATION,
  type DeleteAccountState,
  ERASE_FIELD,
  isDeleteConfirmed,
  RECENT_SIGN_IN_REQUIRED_CODE,
} from "@/lib/delete-account";
import { reportError } from "@/lib/report-error";
import { getSession } from "@/lib/session";

const API_PREFIX = /\/api\/v1(?=\/|$)/u;
const SIGN_IN_AGAIN =
  "Your sign-in has ended. Sign in again, then delete your account.";
const REAUTH_FALLBACK =
  "For your safety, sign in again before deleting your account.";
const FAILED = "Your account could not be deleted. Try again in a moment.";
/** Where a deleted account lands: public, since no session is left. */
const DELETED_PATH = "/account-deleted";

function error(message: string): DeleteAccountState {
  return { status: "error", message };
}

/** An isolated client per call keeps one person's token out of shared state. */
function deleteClient(accessToken: string) {
  const config = getAuthConfig();
  const client = createClient({
    baseURL: config.authApiBaseUrl,
    headers: { Authorization: `Bearer ${accessToken}` },
    options: { cache: "no-store" },
  });
  client.interceptors.request.use((request) => ({
    ...request,
    url: request.url.replace(API_PREFIX, config.authApiPrefix),
    signal: AbortSignal.timeout(15_000),
  }));
  return client;
}

/** `detail` and `code` of the API's error body, when they are strings. */
function errorBody(data: unknown): { code: string | null; detail: string } {
  if (typeof data !== "object" || data === null)
    return { code: null, detail: "" };
  const detail = "detail" in data ? data.detail : undefined;
  const code = "code" in data ? data.code : undefined;
  return {
    code: typeof code === "string" ? code : null,
    detail: typeof detail === "string" ? detail.trim() : "",
  };
}

function refusal(caught: ResponseError): DeleteAccountState | null {
  const { code, detail } = errorBody(caught.data);
  if (caught.status === 401) return error(SIGN_IN_AGAIN);
  if (caught.status === 403 && code === RECENT_SIGN_IN_REQUIRED_CODE) {
    return { status: "reauth", message: detail || REAUTH_FALLBACK };
  }
  // Written for the person: still employed (contact HR first), a superuser, or
  // staff who must sign in with their authenticator.
  if (caught.status === 403 && detail) return error(detail);
  if (caught.status === 429) {
    return error("Too many attempts. Wait a few minutes and try again.");
  }
  return null;
}

/**
 * Delete the signed-in person's own account (anonymised by the API, ADR-0058).
 * The typed confirmation is checked here as well as in the browser. Once the
 * API has deleted the account, every session has ended there; this app's cookie
 * is cleared on the redirect to `/account-deleted`. A failure to clear it is
 * reported but never turns the deletion into an error.
 */
export async function deleteMyAccountAction(
  _previous: DeleteAccountState,
  formData: FormData
): Promise<DeleteAccountState> {
  const confirmation = formData.get(CONFIRM_FIELD);
  if (typeof confirmation !== "string" || !isDeleteConfirmed(confirmation)) {
    return error(`Type ${DELETE_CONFIRMATION} to confirm.`);
  }
  const session = await getSession();
  if (!session) return error(SIGN_IN_AGAIN);

  const body: UserDeleteMe = {
    erase_business_contacts: formData.get(ERASE_FIELD) === "on",
  };
  try {
    await authDeleteUserMe({
      body,
      client: deleteClient(session.accessToken),
    }).unwrap();
  } catch (caught) {
    const state = caught instanceof ResponseError ? refusal(caught) : null;
    if (state) return state;
    reportError(caught, "account-delete");
    return error(FAILED);
  }
  try {
    await clearSessionCookie(getAuthConfig());
  } catch (caught) {
    // The account is already gone and its sessions ended on the API; a cookie
    // left behind only names a dead session.
    reportError(caught, "account-delete-cookie");
  }
  redirect(DELETED_PATH);
}
