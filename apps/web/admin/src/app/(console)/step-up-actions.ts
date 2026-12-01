"use server";

import { isAuthApiError } from "@barrelsgd/auth";
import { redirect } from "next/navigation";
import { reportError } from "@/lib/report-error";
import { requireGate } from "@/lib/staff-gate";
import {
  outcomeForStatus,
  parseStepUpCode,
  type StepUpFormState,
} from "@/lib/step-up";
import { verifyStepUp } from "@/lib/step-up-api";

// Verifies the code only. It never runs the action that asked for it: the user
// submits that action again after "Verified for 10 minutes", so nothing is
// retried automatically.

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

  try {
    await verifyStepUp(gate.accessToken, { code });
  } catch (error) {
    if (!isAuthApiError(error)) throw error;
    if (error.status === UNAUTHORIZED) redirect("/signin?sign_in=expired");
    // A wrong or locked code is an expected outcome; only a fault is reported.
    if (error.status >= SERVER_ERROR) reportError(error, "admin-step-up");
    return outcome(outcomeForStatus(error.status));
  }
  return outcome("verified");
}
