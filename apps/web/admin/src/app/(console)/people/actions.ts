"use server";

import type { Route } from "next";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  grantRoleLink,
  revokeRoleAssignment,
  revokeRoleLink,
} from "@/lib/roles-api";
import { refusedWrite } from "@/lib/roles-errors";
import { isUuid } from "@/lib/roles-form";
import { requireGate } from "@/lib/staff-gate";

// Plain role links and organisation assignments on one person. The API re-checks the
// superuser, the authenticator and any step-up; refusals become fixed notice codes.

async function staffToken(returnTo: string): Promise<string> {
  const gate = await requireGate(returnTo);
  if (gate.status !== "staff") redirect("/");
  return gate.accessToken;
}

function readField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function back(path: string, code: string): never {
  revalidatePath(path);
  redirect(`${path}?notice=${code}` as Route);
}

/** Grant (`intent=grant`) or revoke (`intent=revoke`) a plain role link. */
export async function setPersonRoleAction(formData: FormData): Promise<void> {
  const userId = readField(formData, "user_id");
  const roleId = readField(formData, "role_id");
  const intent = readField(formData, "intent");
  if (!isUuid(userId)) back("/people", "not-found");
  const path = `/people/${userId}`;
  if (!isUuid(roleId) || (intent !== "grant" && intent !== "revoke")) {
    back(path, "failed");
  }
  const token = await staffToken(path);
  let notice = "";
  try {
    if (intent === "grant") {
      await grantRoleLink(token, userId, roleId);
    } else {
      await revokeRoleLink(token, userId, roleId);
    }
  } catch (error) {
    notice = refusedWrite(error, "admin-people").notice;
  }
  if (notice) back(path, notice);
  back(path, intent === "grant" ? "role-granted" : "role-revoked");
}

/** Revoke one organisation role assignment (ADR-0070 section 6). */
export async function revokeAssignmentAction(
  formData: FormData
): Promise<void> {
  const userId = readField(formData, "user_id");
  const assignmentId = readField(formData, "assignment_id");
  if (!isUuid(userId)) back("/people", "not-found");
  const path = `/people/${userId}`;
  if (!isUuid(assignmentId)) back(path, "not-found");
  const token = await staffToken(path);
  let notice = "";
  try {
    await revokeRoleAssignment(token, assignmentId);
  } catch (error) {
    notice = refusedWrite(error, "admin-people").notice;
  }
  back(path, notice || "assignment-revoked");
}
