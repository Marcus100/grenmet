"use server";

import { isAuthApiError } from "@barrelsgd/auth";
import { redirect } from "next/navigation";
import { reportError } from "@/lib/report-error";
import { requireGate } from "@/lib/staff-gate";
import {
  outcomeForStatus,
  parseStepUpCode,
  type StepUpFormState,
  stepUpWindowMinutes,
} from "@/lib/step-up";
import { verifyStepUp } from "@/lib/step-up-api";

// Verifies the code only. It never runs the action that asked for it: the user
// submits that action again after "Verified for <the API's window> minutes", so
// nothing is retried automatically.

const UNAUTHORIZED = 401;
const SERVER_ERROR = 500;

function outcome(value: StepUpFormState["outcome"]): StepUpFormState {
  return { outcome: value };
}

export async function verifyStepUpAction(
  _previous: StepUpFormState,
  formData: FormData
): Promise<StepUpFormState> {
  const code = parseStepUpCode(formData);
  if (!code) return outcome("malformed");

  const gate = await requireGate("/");
  if (gate.status !== "staff") redirect("/");

  let verified: Awaited<ReturnType<typeof verifyStepUp>>;
  try {
    verified = await verifyStepUp(gate.accessToken, { code });
  } catch (error) {
    if (!isAuthApiError(error)) throw error;
    if (error.status === UNAUTHORIZED) redirect("/signin?sign_in=expired");
    // A wrong or locked code is an expected outcome; only a fault is reported.
    if (error.status >= SERVER_ERROR) reportError(error, "admin-step-up");
    return outcome(outcomeForStatus(error.status));
  }
  // The window the API granted (`AUTH_STEP_UP_MAX_AGE_MINUTES`), never a fixed 10.
  return {
    outcome: "verified",
    minutes: stepUpWindowMinutes(
      verified.step_up_verified_at,
      verified.expires_at
    ),
  };
}
