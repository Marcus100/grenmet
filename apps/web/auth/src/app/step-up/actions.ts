"use server";

import {
  passkeyOptionsPublicSchema,
  type StepUpCeremonyVerify,
  stepUpCompletedSchema,
  stepUpRequestInfoSchema,
} from "@barrelsgd/api-client";
import { authApiFetch } from "@barrelsgd/auth/server";
import { cookies } from "next/headers";
import { getAuthConfig } from "@/lib/auth-config";
import { env } from "@/lib/env";
import { reportError } from "@/lib/report-error";
import { getSafeReturnTo } from "@/lib/return-to";
import {
  exchangeSessionForAccessToken,
  isAuthApiError,
  readSessionCookie,
} from "@/lib/session";

// The passkey ceremony of a step-up request (ADR-0082 decision 6). The auth-site
// account session is the person approving; the API checks it is the request's person.
// The ceremony token stays in a cookie only the server reads, as the API asks.

const CEREMONY_COOKIE = "step_up_ceremony";
const CEREMONY_SECONDS = 5 * 60;
const UNAUTHORIZED = 401;
const SERVER_ERROR = 500;

export type DescribeResult =
  | { ok: true; appLabel: string; action: string | null }
  | { ok: false; reason: "sign-in" | "failed" };

export type OptionsResult =
  | { ok: true; options: Record<string, unknown> }
  | { ok: false; reason: "sign-in" | "failed" };

export type VerifyResult =
  | { ok: true; returnUrl: string }
  | { ok: false; reason: "sign-in" | "failed" };

async function accessToken(): Promise<string | null> {
  const session = await readSessionCookie();
  if (!session) return null;
  try {
    return (await exchangeSessionForAccessToken(session)).access_token;
  } catch (error) {
    if (isAuthApiError(error) && error.status === UNAUTHORIZED) return null;
    throw error;
  }
}

function refused(error: unknown): { ok: false; reason: "sign-in" | "failed" } {
  if (!isAuthApiError(error)) throw error;
  if (error.status === UNAUTHORIZED) return { ok: false, reason: "sign-in" };
  if (error.status >= SERVER_ERROR) reportError(error, "auth-step-up");
  return { ok: false, reason: "failed" };
}

export async function describeStepUpAction(
  requestId: string
): Promise<DescribeResult> {
  const token = await accessToken();
  if (!token) return { ok: false, reason: "sign-in" };
  try {
    const info = await authApiFetch(
      getAuthConfig(),
      "/auth/passkeys/step-up/describe",
      stepUpRequestInfoSchema,
      {
        accessToken: token,
        method: "POST",
        body: { request_id: requestId },
      }
    );
    return { ok: true, appLabel: info.app_label, action: info.action };
  } catch (error) {
    return refused(error);
  }
}

export async function stepUpOptionsAction(
  requestId: string
): Promise<OptionsResult> {
  const token = await accessToken();
  if (!token) return { ok: false, reason: "sign-in" };
  try {
    const started = await authApiFetch(
      getAuthConfig(),
      "/auth/passkeys/step-up/options",
      passkeyOptionsPublicSchema,
      {
        accessToken: token,
        method: "POST",
        body: { request_id: requestId },
      }
    );
    (await cookies()).set(CEREMONY_COOKIE, started.ceremony_token, {
      httpOnly: true,
      maxAge: CEREMONY_SECONDS,
      path: "/step-up",
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
    });
    return { ok: true, options: started.options };
  } catch (error) {
    return refused(error);
  }
}

export async function stepUpVerifyAction(
  requestId: string,
  credential: StepUpCeremonyVerify["credential"]
): Promise<VerifyResult> {
  const token = await accessToken();
  if (!token) return { ok: false, reason: "sign-in" };
  const store = await cookies();
  const ceremony = store.get(CEREMONY_COOKIE)?.value;
  store.delete(CEREMONY_COOKIE);
  if (!ceremony) return { ok: false, reason: "failed" };
  try {
    const done = await authApiFetch(
      getAuthConfig(),
      "/auth/passkeys/step-up/verify",
      stepUpCompletedSchema,
      {
        accessToken: token,
        method: "POST",
        body: {
          request_id: requestId,
          ceremony_token: ceremony,
          credential,
        },
      }
    );
    // The API stored this address when the request was made; it is still only
    // followed on a host this site is allowed to return to.
    const returnUrl = getSafeReturnTo(done.return_url);
    return returnUrl
      ? { ok: true, returnUrl }
      : { ok: false, reason: "failed" };
  } catch (error) {
    return refused(error);
  }
}
