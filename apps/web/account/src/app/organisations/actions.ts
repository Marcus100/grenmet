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

/** An emailed token is URL-safe base64: keep anything else out of the request. */
const TOKEN = /^[A-Za-z0-9_-]{10,200}$/u;

/**
 * Accept an invitation. The token arrives from the hidden form field and is
 * sent to the API in the request body. Outcomes become fixed notice codes, so
 * no message is reflected from a URL.
 */
export async function acceptInvitation(formData: FormData): Promise<never> {
  const token = String(formData.get("token") ?? "");
  const session = await getSession();
  if (!session) redirect("/signin?returnTo=%2Forganisations");
  if (!TOKEN.test(token)) redirect("/organisations/accept?notice=invalid");

  let destination: "joined" | "invalid" | "wrong-email" | "failed";
  try {
    await acceptOrganisationInvitation(session.accessToken, token);
    destination = "joined";
  } catch (error) {
    if (errorStatus(error) === 401) {
      redirect("/signin?sign_in=expired&returnTo=%2Forganisations");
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
