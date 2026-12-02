import { readSessionCookie } from "@barrelsgd/auth/server";
import { AppLauncher } from "@barrelsgd/ui/components/app-launcher";
import {
  buildLauncherGroups,
  type LauncherAccountApp,
} from "@barrelsgd/ui/lib/app-launcher";
import { env } from "@/env";
import { listAccountApps } from "@/lib/account-apps";
import { getAuthConfig } from "@/lib/auth-config";
import { reportError } from "@/lib/report-error";

async function readApps(): Promise<readonly LauncherAccountApp[] | null> {
  try {
    const token = await readSessionCookie(getAuthConfig());
    return token ? await listAccountApps(token) : null;
  } catch (error) {
    reportError(error, "account-launcher");
    return null;
  }
}

/** The header app grid: the person's apps, or the public list if unreadable. */
export async function AccountLauncher() {
  const groups = buildLauncherGroups(await readApps(), {
    account: "/",
    "barrels-admin": env.ADMIN_APP_URL,
    bookings: env.BOOKINGS_APP_URL,
    events: env.EVENTS_APP_URL,
  });
  return <AppLauncher groups={groups} />;
}
