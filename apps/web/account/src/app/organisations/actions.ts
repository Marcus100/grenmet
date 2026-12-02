"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  acceptOrganisationInvitation,
  describeAcceptFailure,
} from "@/lib/account-organisations";
import { errorStatus } from "@/lib/org-rewards-errors";
import { reportError } from "@/lib/report-error";
import { getSession } from "@/lib/session";
import { signInPath } from "@/lib/sign-in-path";

/** An emailed token is URL-safe base64: keep anything else out of the request. */
const TOKEN = /^[A-Za-z0-9_-]{10,200}$/u;

/**
 * Accept an invitation. The token arrives from the hidden form field and is
 * sent to the API in the request body. Outcomes become fixed notice codes, so
 * no message is reflected from a URL.
 */
export async function acceptInvitation(formData: FormData): Promise<never> {
  const token = String(formData.get("token") ?? "");
  // After signing in again, come back to this very invitation. A token that
  // fails the shape check never goes into a URL.
  const here = TOKEN.test(token)
    ? `/organisations/accept?${new URLSearchParams({ token })}`
    : "/organisations";
  const session = await getSession();
  if (!session) redirect(signInPath(here));
  if (!TOKEN.test(token)) redirect("/organisations/accept?notice=invalid");

  let destination: "joined" | "invalid" | "wrong-email" | "failed";
  try {
    await acceptOrganisationInvitation(session.accessToken, token);
    destination = "joined";
  } catch (error) {
    if (errorStatus(error) === 401) {
      redirect(signInPath(here, { expired: true }));
    }
    destination = describeAcceptFailure(error);
    if (destination === "failed") {
      reportError(error, "organisations-accept-invitation");
    }
  }

  if (destination === "joined") {
    revalidatePath("/organisations");
    redirect("/organisations?notice=joined");
  }
  redirect(`/organisations/accept?notice=${destination}`);
}
