import { processEnv } from "../../../../tests/kit";
import { requireJourneyStack } from "../../../../tests/kit/journey-guard";

// A page-based credential or code request is allowed only on the browser-journeys
// stack (tests/kit/journey-guard.ts). Call this before the first such request in a test.
const DEFAULT_API_URL = "http://127.0.0.1:8000/api/v1";

export function requireJourneyApi(): Promise<void> {
  return requireJourneyStack(processEnv.E2E_API_URL ?? DEFAULT_API_URL);
}
