import { getEffectiveAccess } from "@barrelsgd/auth/server";
import type { Metadata } from "next";
import { AccountPage } from "@/components/account-page";
import { SettingsSection, StatusBadge } from "@/components/settings-rows";
import { getAuthConfig } from "@/lib/auth-config";
import { groupPermissions } from "@/lib/permissions";
import { reportError } from "@/lib/report-error";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Access — Barrels" };
export const dynamic = "force-dynamic";

export default async function AccessPage() {
  const session = await requireSession("/access");
  const access = await getEffectiveAccess(
    getAuthConfig(),
    session.accessToken
  ).catch((error: unknown) => {
    reportError(error, "account-access");
    return null;
  });

  return (
    <AccountPage
      current="access"
      description="What your roles let you do. Ask an administrator to change them."
      title="Access"
    >
      {access ? (
        <div className="space-y-10">
          <SettingsSection title="Roles">
            <div className="flex flex-wrap gap-2 py-5">
              {access.is_superuser ? (
                <StatusBadge tone="on">Administrator</StatusBadge>
              ) : null}
              {access.role_names.map((role) => (
                <StatusBadge key={role} tone="neutral">
                  {role}
                </StatusBadge>
              ))}
              {access.role_names.length === 0 && !access.is_superuser ? (
                <p className="text-muted-foreground text-sm">
                  No roles yet. An administrator assigns them after approving
                  your account.
                </p>
              ) : null}
            </div>
          </SettingsSection>

          <SettingsSection title="Permissions">
            {access.is_superuser ? (
              <p className="text-muted-foreground py-5 text-sm">
                Administrators have every permission.
              </p>
            ) : null}
            {groupPermissions(access.permission_keys).map(([area, keys]) => (
              <details className="group py-4" key={area}>
                <summary className="text-foreground flex cursor-pointer list-none items-center justify-between text-sm font-medium">
                  <span className="capitalize">
                    {area.replaceAll("_", " ")}
                  </span>
                  <span className="text-muted-foreground">
                    {keys.length}{" "}
                    {keys.length === 1 ? "permission" : "permissions"}
                  </span>
                </summary>
                <ul className="text-body-sm text-muted-foreground mt-3 space-y-1 font-mono">
                  {keys.map((key) => (
                    <li key={key}>{key}</li>
                  ))}
                </ul>
              </details>
            ))}
          </SettingsSection>
        </div>
      ) : (
        <p className="text-destructive text-sm" role="alert">
          Access details could not be loaded. Refresh to try again.
        </p>
      )}
    </AccountPage>
  );
}
