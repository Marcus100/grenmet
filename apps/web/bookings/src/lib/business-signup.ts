// Whether a business can sign itself up right now (ADR-0066, #2048), from the
// public API. Server only: it reads the server-side API address and forwards the
// visitor's own address, so the API's rate limit counts each visitor.

import "server-only";

import {
  bookingsGetBusinessSignupStatus,
  createClient,
} from "@barrelsgd/api-client";
import { headers } from "next/headers";
import { cache } from "react";
import { env } from "@/env";
import { redactRequest } from "@/lib/redact-request";
import { reportError } from "@/lib/report-error";
import { visitorHeaders } from "@/lib/visitor-headers";

export interface SignupStatus {
  /** True while `POST /bookings/me/organisations` answers. */
  enabled: boolean;
  /** The free trial a new business gets, in days. */
  trialDays: number;
}

/** Used when the API cannot say: offer the staff route, never a form that 404s. */
export const SIGNUP_CLOSED: SignupStatus = { enabled: false, trialDays: 30 };

/**
 * The switch, read once per request. A failed read is reported and counts as
 * closed, so the page still renders and points to Barrels support.
 */
export const getSignupStatus = cache(async (): Promise<SignupStatus> => {
  try {
    const client = createClient({
      baseURL: env.AUTH_API_URL,
      headers: visitorHeaders(
        await headers(),
        env.TRUSTED_WEB_SECRET,
        env.VISITOR_IP_PROXY_HOPS
      ),
    });
    const status = await bookingsGetBusinessSignupStatus({ client })
      .unwrap()
      .catch(redactRequest);
    return { enabled: status.enabled, trialDays: status.trial_days };
  } catch (error) {
    reportError(error, "bookings-signup-status");
    return SIGNUP_CLOSED;
  }
});
