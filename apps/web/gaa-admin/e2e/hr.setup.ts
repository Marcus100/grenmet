import { test as setup } from "@playwright/test";
import {
  declinedConsent,
  processEnv,
  sessionStorageState,
  signInViaApi,
  storageStatePath,
  writeStorageState,
} from "../../../../tests/kit";
import { isLoopbackApi } from "../../../../tests/kit/accounts";
import { ACCOUNTS, ORIGIN, REQUESTER_INDEX } from "./hr-accounts";
import { isJourneyStack } from "./journey-stack";

// Signs the two accounts of the HR request journey in through the API and saves
// their sessions as storage state (tests/kit, #3072). The accounts are created by
// apps/api/fastapi/scripts/seed_e2e_hr.py, which scripts/verification/e2e-api.sh
// runs in `prepare`; they exist only in a throwaway local database.

const API_URL = processEnv.E2E_API_URL ?? "http://127.0.0.1:8000/api/v1";
// A plain black 16 by 16 PNG: a valid signature image (the API accepts 16 to 2000
// pixels wide).
const SIGNATURE_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAEElEQVR4nGNgGAWjYBTAAAADEAABPywr7AAAAABJRU5ErkJggg==";

setup("the HR journey accounts are signed in through the API", async () => {
  if (!isLoopbackApi(API_URL)) {
    throw new Error("The HR journey accounts exist only in a local database.");
  }
  // Not the journey stack (a developer's own API): sign nobody in, so the journey
  // skips instead of approving and emailing there.
  setup.skip(!(await isJourneyStack(API_URL)), "Not the browser-journeys API.");
  for (const [index, account] of ACCOUNTS.entries()) {
    const session = await signInViaApi(API_URL, account);
    await writeStorageState(
      storageStatePath(index),
      sessionStorageState({
        cookieName: "admin_session",
        sessionToken: session.sessionToken,
        expiresAt: session.expiresAt,
        origin: ORIGIN,
        origins: [declinedConsent(ORIGIN)],
      })
    );
    if (index !== REQUESTER_INDEX) {
      continue;
    }
    // The requester has already saved a signature in their profile, so the form's
    // "Sign & submit" is enabled. This is setup, not part of the journey.
    const exchange = await fetch(`${API_URL}/auth/sessions/access-token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ session_token: session.sessionToken }),
    });
    if (!exchange.ok) {
      throw new Error(
        [
          "Exchanging the requester session failed with status",
          exchange.status,
        ].join(" ")
      );
    }
    const { access_token: accessToken } = (await exchange.json()) as {
      access_token: string;
    };
    const saved = await fetch(`${API_URL}/hr/signature/me`, {
      method: "PUT",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ image_data_url: SIGNATURE_DATA_URL }),
    });
    if (!saved.ok) {
      throw new Error(
        `Saving the requester signature failed: ${saved.status}.`
      );
    }
  }
});
