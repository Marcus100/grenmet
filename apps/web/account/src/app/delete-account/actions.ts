"use server";

import { messageSchema, type UserDeleteMe } from "@barrelsgd/api-client";
import { isAuthApiError } from "@barrelsgd/auth";
import { authApiFetch, clearSessionCookie } from "@barrelsgd/auth/server";
import { getAuthConfig } from "@/lib/auth-config";
import {
  DELETE_CONFIRMATION,
  type DeleteAccountState,
  isDeleteConfirmed,
} from "@/lib/delete-account";
import { reportError } from "@/lib/report-error";
import { getSession } from "@/lib/session";

const ME_PATH = "/auth/users/me";
const SIGN_IN_AGAIN =
  "Your sign-in has ended. Sign in again, then delete your account.";
const FAILED = "Your account could not be deleted. Try again in a moment.";
const messageParser = {
  parse: (payload: unknown) => messageSchema.parse(payload),
};

function error(message: string): DeleteAccountState {
  return { status: "error", message };
}

/**
 * Delete the signed-in person's own account (anonymised by the API, ADR-0058).
 * The typed confirmation is checked here as well as in the browser. On success
 * every session has already ended on the API; this app's cookie is cleared so
 * the browser is signed out too.
 */
export async function deleteMyAccountAction(input: {
  readonly confirmation: string;
  readonly eraseBusinessContacts: boolean;
}): Promise<DeleteAccountState> {
  if (!isDeleteConfirmed(input.confirmation)) {
    return error(`Type ${DELETE_CONFIRMATION} to confirm.`);
  }
  const config = getAuthConfig();
  const session = await getSession();
  if (!session) return error(SIGN_IN_AGAIN);

  const body: UserDeleteMe = {
    erase_business_contacts: input.eraseBusinessContacts === true,
  };
  try {
    await authApiFetch(config, ME_PATH, messageParser, {
      accessToken: session.accessToken,
      body,
      method: "DELETE",
    });
  } catch (caught) {
    if (isAuthApiError(caught)) {
      if (caught.status === 401) return error(SIGN_IN_AGAIN);
      // Written for the person: still employed (contact HR first), a superuser,
      // or staff who must sign in with their authenticator.
      if (caught.status === 403 && caught.detail.trim() !== "") {
        return error(caught.detail);
      }
      if (caught.status === 429) {
        return error("Too many attempts. Wait a few minutes and try again.");
      }
    }
    reportError(caught, "account-delete");
    return error(FAILED);
  }
  await clearSessionCookie(config);
  return { status: "deleted" };
}
