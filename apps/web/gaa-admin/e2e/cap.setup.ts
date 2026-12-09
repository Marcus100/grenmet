import { test as setup } from "@playwright/test";
import {
  accountPool,
  declinedConsent,
  processEnv,
  sessionStorageState,
  signInViaApi,
  storageStatePath,
  writeStorageState,
} from "../../../../tests/kit";
import { isLoopbackApi } from "../../../../tests/kit/accounts";
import { CAP_ACCOUNT_INDEX, ORIGIN } from "./cap-accounts";
import { isJourneyStack } from "./journey-stack";

// Signs the CAP desk journey's account in through the API and saves the session
// as storage state (tests/kit, #3070). The account is the seeded first
// superuser, which exists only in a throwaway local database (scripts/verification/
// e2e-api.sh prepare, which also seeds the CAP approval policy: scripts/
// seed_e2e_cap.py); the kit refuses any other API for it.

const API_URL = processEnv.E2E_API_URL ?? "http://127.0.0.1:8000/api/v1";

setup("the CAP desk account is signed in through the API", async () => {
  if (!isLoopbackApi(API_URL)) {
    throw new Error("The CAP journey account exists only in a local database.");
  }
  // Not the journey stack (a developer's own API): sign nobody in, so the journey
  // skips instead of publishing there.
  setup.skip(!(await isJourneyStack(API_URL)), "Not the browser-journeys API.");
  const [account] = accountPool(processEnv);
  if (!account) {
    throw new Error("No e2e account is configured.");
  }
  const session = await signInViaApi(API_URL, account);
  await writeStorageState(
    storageStatePath(CAP_ACCOUNT_INDEX),
    sessionStorageState({
      cookieName: "admin_session",
      sessionToken: session.sessionToken,
      expiresAt: session.expiresAt,
      origin: ORIGIN,
      origins: [declinedConsent(ORIGIN)],
    })
  );
});
