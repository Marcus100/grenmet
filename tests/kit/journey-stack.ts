import { processEnv } from "./env";

// The browser journeys publish real warnings and sign in a seeded superuser, so
// they run only against the stack scripts/verification/e2e-api.sh starts, never a
// developer's own API (whose worker may send real email or push). That script
// names the API project "... (browser journeys)" (PROJECT_NAME), which the
// unauthenticated API reference page carries in its <title>. A loopback host
// alone is not enough: an SSH port-forward to a real API is loopback too.

const JOURNEY_MARKER = "(browser journeys)";
const TITLE = /<title>([^<]*)<\/title>/u;
const TRAILING_PATH = /\/api\/v1\/?$/u;

/**
 * True on the journey stack. Elsewhere it is false (callers skip), except in CI,
 * where a missing marker means PROJECT_NAME drifted and must fail, not skip green.
 */
export async function isJourneyStack(apiUrl: string): Promise<boolean> {
  const found = await hasMarker(apiUrl);
  if (!found && processEnv.CI) {
    throw new Error("Journey stack marker missing in CI.");
  }
  return found;
}

async function hasMarker(apiUrl: string): Promise<boolean> {
  // An unreachable API is "not the journey stack": locally the journeys skip; in
  // CI the caller turns the false into a failure.
  let response: Response;
  try {
    response = await fetch(`${apiUrl.replace(TRAILING_PATH, "")}/scalar`);
  } catch {
    return false;
  }
  if (!response.ok) {
    return false;
  }
  const title = TITLE.exec(await response.text());
  return Boolean(title?.[1]?.includes(JOURNEY_MARKER));
}
