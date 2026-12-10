import "server-only";

import type { Route } from "next";
import { reportError } from "@/lib/report-error";
import { signInPath } from "@/lib/sign-in-links";
import { listPasskeys } from "./passkey-api";
import { hasPasskeyOffer, rememberPasskeyOffer } from "./passkey-cookies";
import { isAuthApiError } from "./session";

/**
 * Where a code sign-in goes next: the one-time upgrade prompt, or `returnTo`.
 *
 * The prompt is offered once per browser (the offer marker is set the moment
 * it is offered, and dismissing it keeps it set for 90 days) and only to an
 * account with no passkey. A flag that is off (404), a failed lookup or any
 * other problem means no prompt: sign-in itself must never fail because of
 * the upgrade. Browser support is checked on the prompt page, not here. A
 * sign-in already headed for the prompt (a signed-out visit to it) is not
 * wrapped in a second one.
 */
export async function passkeyUpgradeDestination(
  accessToken: string,
  returnTo: Route | null
): Promise<Route | null> {
  if (returnTo !== null && isPasskeyPromptPath(returnTo)) return null;
  try {
    if (await hasPasskeyOffer()) return null;
    const passkeys = await listPasskeys(accessToken);
    if (passkeys.length > 0) return null;
    await rememberPasskeyOffer();
    return signInPath("/passkeys/new", { returnTo });
  } catch (error) {
    if (!isAuthApiError(error) || error.status >= 500) {
      reportError(error, "auth-passkey-offer");
    }
    return null;
  }
}

const PASSKEY_PROMPT_PATH = "/passkeys/new";
const QUERY_OR_HASH = /[?#]/u;

function isPasskeyPromptPath(returnTo: string): boolean {
  const path = returnTo.split(QUERY_OR_HASH, 1)[0];
  return path === PASSKEY_PROMPT_PATH || path === `${PASSKEY_PROMPT_PATH}/`;
}
