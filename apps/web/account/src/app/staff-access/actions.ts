"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requestStaffAccess } from "@/lib/account-user-api";
import { reportError } from "@/lib/report-error";
import { getSession } from "@/lib/session";

/**
 * A staff-access request for the signed-in person. A failure is reported and
 * the page shows the request as not yet sent; the typed-nothing form has no
 * fields to keep.
 */
export async function requestStaffAccessAction(): Promise<void> {
  const session = await getSession();
  if (!session) redirect("/signin?returnTo=%2Fprofile");
  try {
    await requestStaffAccess(session.accessToken);
  } catch (error) {
    reportError(error, "account-staff-access");
  }
  revalidatePath("/profile");
}
