"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "@/env";
import { ONBOARDING_COOKIE, ONBOARDING_COOKIE_MAX_AGE } from "@/lib/onboarding";
import { requireSession } from "@/lib/session";

/**
 * "Skip setup" and "Finish": remember on this device that the flow is over and
 * go to account home. Nothing is saved on the account, and nothing blocks use.
 */
export async function finishOnboardingAction(): Promise<void> {
  await requireSession("/welcome");
  const store = await cookies();
  store.set(ONBOARDING_COOKIE, "1", {
    httpOnly: true,
    maxAge: ONBOARDING_COOKIE_MAX_AGE,
    path: "/",
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
  });
  redirect("/");
}
